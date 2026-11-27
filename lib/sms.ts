// SMS sending (server-only). Provider is chosen by env:
//   NEXTSMS_API_TOKEN + NEXTSMS_SENDER_ID  → NextSMS v2 API (https://messaging-service.co.tz), Bearer token
//   NEXTSMS_TEST=1                         → NextSMS's own test endpoint (validates the request, delivers nothing, costs nothing)
//   SMS_PROVIDER=log                       → development only: logs instead of sending
// Request shape confirmed against a working NextSMS v2 integration: POST /api/sms/v2/text/single with
// { from, to, text, flash: 0 } and header "Authorization: Bearer <token>".

const env = (k: string) => (process.env[k] ?? "").trim().replace(/^["']+|["']+$/g, "");

export type SmsProvider = "nextsms" | "log" | "none";

export function smsProvider(): SmsProvider {
  if (env("SMS_PROVIDER") === "log" && process.env.NODE_ENV !== "production") return "log"; // never "pretend-send" in production
  if (env("NEXTSMS_API_TOKEN") && env("NEXTSMS_SENDER_ID")) return "nextsms";
  return "none";
}
export const smsConfigured = () => smsProvider() !== "none";

export type SendResult = { ok: true; ref: string | null } | { ok: false; error: string };

/** @param to 255XXXXXXXXX */
export async function sendSms(to: string, text: string, reference?: string): Promise<SendResult> {
  const provider = smsProvider();
  if (provider === "none") return { ok: false, error: "SMS not configured" };
  if (!/^255\d{9}$/.test(to)) return { ok: false, error: "invalid phone number" };
  if (provider === "log") {
    console.log(`[sms:log] to=${to} text=${JSON.stringify(text)}`);
    return { ok: true, ref: "log" };
  }

  const base = (env("NEXTSMS_API_URL") || "https://messaging-service.co.tz").replace(/\/$/, "");
  const path = env("NEXTSMS_TEST") === "1" ? "/api/sms/v2/test/text/single" : "/api/sms/v2/text/single";
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("NEXTSMS_API_TOKEN")}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ from: env("NEXTSMS_SENDER_ID"), to, text, flash: 0, ...(reference ? { reference } : {}) }),
      signal: AbortSignal.timeout(20_000),
    });
    return await readSendResponse(res);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : "network" };
  }
}

type NextSmsReply = {
  messages?: { status?: { groupName?: string; name?: string; description?: string } }[];
  message?: string;
};

/** Shared by SMS and WhatsApp. messageId is a 64-bit integer that JSON.parse would round, so it is read from the raw text. */
async function readSendResponse(res: Response): Promise<SendResult> {
  const raw = await res.text();
  let j: NextSmsReply | null = null;
  try { j = JSON.parse(raw) as NextSmsReply; } catch { /* not JSON */ }
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}${j?.message ? `: ${j.message}` : ""}`.slice(0, 200) };
  const m = j?.messages?.[0];
  const group = m?.status?.groupName?.toUpperCase() ?? "";
  // PENDING / DELIVERED / SENT / ACCEPTED are fine; REJECTED / FAILED / UNDELIVERABLE / EXPIRED are not.
  if (group && !/^(PENDING|DELIVERED|SENT|ACCEPTED)/.test(group)) {
    return { ok: false, error: `${group} ${m?.status?.name ?? ""} ${m?.status?.description ?? ""}`.trim().slice(0, 200) };
  }
  const id = /"messageId"\s*:\s*"?(\d+)"?/.exec(raw)?.[1] ?? null;
  return { ok: true, ref: id };
}

/**
 * WhatsApp template message (one recipient). Needs an APPROVED template; values are keyed by the template's
 * placeholder names without braces (e.g. variable1, variable2). `urlSuffix` fills a dynamic "visit website" button.
 * @param to 255XXXXXXXXX
 */
export async function sendWhatsAppTemplate(
  to: string,
  template: string,
  values: Record<string, string>,
  opts: { urlSuffix?: string; reference?: string } = {},
): Promise<SendResult> {
  if (smsProvider() !== "nextsms") return { ok: false, error: "WhatsApp not configured" };
  if (!/^255\d{9}$/.test(to)) return { ok: false, error: "invalid phone number" };
  if (Object.values(values).some((v) => !v.trim())) return { ok: false, error: "empty template value" }; // NextSMS refuses empty values
  const base = (env("NEXTSMS_API_URL") || "https://messaging-service.co.tz").replace(/\/$/, "");
  const path = env("NEXTSMS_TEST") === "1" ? "/api/whatsapp/v2/test/text/single" : "/api/whatsapp/v2/text/single";
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("NEXTSMS_API_TOKEN")}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        account: env("NEXTSMS_WA_ACCOUNT") || "Flowercooks",
        template,
        to: [Number(to)], // WhatsApp wants numbers, not strings
        ...(Object.keys(values).length ? { personalisation: [values] } : {}),
        ...(opts.urlSuffix ? { button: { personalisation: { url_link: { parameters: [opts.urlSuffix] } } } } : {}),
        ...(opts.reference ? { reference: opts.reference } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    return await readSendResponse(res);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : "network" };
  }
}

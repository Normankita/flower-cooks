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
    const j = (await res.json().catch(() => null)) as {
      messages?: { id?: string; messageId?: string; status?: { groupName?: string; name?: string; description?: string } }[];
      id?: string;
      message?: string;
    } | null;
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}${j?.message ? `: ${j.message}` : ""}`.slice(0, 200) };
    const m = j?.messages?.[0];
    const group = m?.status?.groupName?.toUpperCase() ?? "";
    // PENDING / DELIVERED / SENT are acceptable; REJECTED / UNDELIVERABLE / EXPIRED are not.
    if (group && !/^(PENDING|DELIVERED|SENT|ACCEPTED)/.test(group)) {
      return { ok: false, error: `${group} ${m?.status?.name ?? ""} ${m?.status?.description ?? ""}`.trim().slice(0, 200) };
    }
    const ref = m?.messageId ?? m?.id ?? j?.id;
    return { ok: true, ref: ref != null ? String(ref) : null }; // NextSMS returns the id as a number
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : "network" };
  }
}

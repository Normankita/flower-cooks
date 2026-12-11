/**
 * Optional "follow our WhatsApp Channel" link. Set WHATSAPP_CHANNEL_URL (server env, no rebuild needed).
 * Only real WhatsApp channel links are accepted, so a typo or a pasted-in foreign URL can never be shown to customers.
 */
export function channelUrl(raw: string | undefined | null): string | null {
  const s = (raw ?? "").trim().replace(/^["']+|["']+$/g, "");
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:") return null;
  if (host !== "whatsapp.com" && host !== "www.whatsapp.com") return null;
  if (!/^\/channel\/[A-Za-z0-9_-]{6,}\/?$/.test(u.pathname)) return null;
  return `https://whatsapp.com${u.pathname.replace(/\/$/, "")}`;
}

export const whatsappChannel = () => channelUrl(process.env.WHATSAPP_CHANNEL_URL);

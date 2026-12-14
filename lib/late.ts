// Texts and wording for LATE requests (after the cutoff). Pure, no imports, plain GSM-7 so each SMS costs the fewest segments.

const OFFSET = 3 * 3600_000; // East Africa Time, UTC+3 all year
const DAYS = ["Jumapili", "Jumatatu", "Jumanne", "Jumatano", "Alhamisi", "Ijumaa", "Jumamosi"];

/** Swahili clock for an EAT hour/minute: 13:00 → "saa 7 mchana", 08:30 → "saa 2:30 asubuhi" (Swahili hours start at 06:00). */
export function swahiliClock(h: number, min = 0): string {
  const sw = ((h - 6 + 24) % 12) || 12;
  const part = h >= 6 && h < 12 ? "asubuhi" : h >= 12 && h < 16 ? "mchana" : h >= 16 && h < 19 ? "jioni" : "usiku";
  return `saa ${sw}${min ? `:${String(min).padStart(2, "0")}` : ""} ${part}`;
}

const eatParts = (d: Date) => {
  const s = new Date(d.getTime() + OFFSET);
  return { dayNum: Math.floor(s.getTime() / 86400_000), dow: s.getUTCDay(), h: s.getUTCHours(), min: s.getUTCMinutes() };
};

/**
 * When the food arrives, worded relative to NOW so nobody is confused:
 * same day → "leo saa 7 mchana", next day → "kesho saa 7 mchana", later → "Ijumaa saa 7 mchana".
 * If the delivery time has already passed, "hivi karibuni".
 */
export function deliveryWhen(deliveryAt: Date | string, now: Date = new Date()): string {
  const d = new Date(deliveryAt);
  if (d.getTime() <= now.getTime()) return "hivi karibuni";
  const a = eatParts(d);
  const b = eatParts(now);
  const clock = swahiliClock(a.h, a.min);
  const gap = a.dayNum - b.dayNum;
  if (gap === 0) return `leo ${clock}`;
  if (gap === 1) return `kesho ${clock}`;
  return `${DAYS[a.dow]} ${clock}`;
}

type Names = { brand: string; name: string };

export const lateAcceptedText = (o: Names & { when: string }) =>
  `${o.brand}: Habari ${o.name}, habari njema! Ombi lako la biriani limekubaliwa. Tutakuletea ${o.when}. Asante kwa kutuchagua!`;

export const lateDeclinedText = (o: Names) =>
  `${o.brand}: Habari ${o.name}, samahani, hatuwezi kupokea ombi lako wiki hii kwa sababu biriani zimeisha. Karibu tena wiki ijayo. Asante kwa kutuelewa!`;

/** To the cook: a new late request is waiting. `pending` counts all waiting requests, including this one. */
export const cookAlertText = (o: { brand: string; name: string; portions: number; pending: number; url: string }) =>
  `${o.brand}: Ombi jipya la ziada: ${o.name}, biriani ${o.portions}.${o.pending > 1 ? ` Yanayosubiri: ${o.pending}.` : ""} Fungua: ${o.url}`;

/** Don't text the cook again if she was alerted this recently (a burst of requests becomes one SMS). */
export const ALERT_GAP_MS = 20 * 60_000;
export const shouldAlertCook = (otherPendingCreatedAt: (string | Date)[], now = Date.now()) =>
  !otherPendingCreatedAt.some((t) => now - new Date(t).getTime() < ALERT_GAP_MS);

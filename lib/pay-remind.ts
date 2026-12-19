// Payment follow-up: who needs a reminder, the reminder text, and the cook's daily summary. Pure, no imports.
// Plain GSM-7 text (no emoji / curly quotes) so every SMS costs the fewest segments.

export type PayOrder = {
  id: string;
  customer_id: string;
  name: string;
  phone: string;
  total: number;
  status: string;
  payment_status: string;
  payment_method: string;
};

/**
 * A customer owes a reminder when an order (Lipa or cash) was delivered and nothing has been paid or reported yet.
 * `pastDelivery` (the cycle's delivery time has passed) also counts an order the cook forgot to mark "Imeletwa".
 */
export const needsReminder = (o: Pick<PayOrder, "status" | "payment_status" | "payment_method">, pastDelivery = false) =>
  (o.status === "delivered" || (pastDelivery && o.status === "confirmed")) && o.payment_status === "unpaid";

export type Debtor = { customerId: string; name: string; phone: string; total: number; orderId: string };

/** One row per customer (several orders in a cycle are added together; the link points at the first). */
export function groupDebtors(orders: PayOrder[], pastDelivery = false): Debtor[] {
  const by = new Map<string, Debtor>();
  for (const o of orders) {
    if (!needsReminder(o, pastDelivery)) continue;
    const d = by.get(o.customer_id);
    if (d) d.total += o.total;
    else by.set(o.customer_id, { customerId: o.customer_id, name: o.name, phone: o.phone, total: o.total, orderId: o.id });
  }
  return [...by.values()];
}

const money = (n: number) => "TSh " + n.toLocaleString("en-US");

/**
 * Polite reminder to one customer. Says how to pay (Selcom Lipa Namba + account name) and how to let us know
 * (pay-then-send-the-message link, or just tell us). "puuza" covers anyone who paid a moment ago.
 */
export function payReminderText(o: { brand: string; name: string; amount: number; namba: string; account?: string | null; url: string }): string {
  const acc = o.account ? ` (jina: ${o.account})` : "";
  return (
    `${o.brand}: Habari ${o.name}, asante kwa oda yako! Tafadhali kamilisha malipo ya ${money(o.amount)} kupitia Selcom Lipa Namba ${o.namba}${acc}. ` +
    `Ukimaliza, tuma ujumbe wa malipo hapa: ${o.url} au tuambie umelipa. Kama umeshalipa (hata pesa taslimu), tafadhali puuza ujumbe huu. Asante!`
  );
}

const first = (n: string) => n.trim().split(/\s+/)[0] || n;

/** The cook's daily summary of money still to confirm. Null when there is nothing to say (no SMS is sent). */
export function cookDigestText(o: {
  brand: string;
  unpaid: { name: string; total: number }[];
  reported: number;
  url: string;
}): string | null {
  if (o.unpaid.length === 0 && o.reported === 0) return null;
  const parts: string[] = [];
  if (o.unpaid.length > 0) {
    const sum = o.unpaid.reduce((s, x) => s + x.total, 0);
    const shown = o.unpaid.slice(0, 4).map((x) => first(x.name));
    const more = o.unpaid.length > shown.length ? ` +${o.unpaid.length - shown.length}` : "";
    parts.push(`Hawajalipa: ${o.unpaid.length} (${money(sum)}): ${shown.join(", ")}${more}.`);
  }
  if (o.reported > 0) parts.push(`Wametaja muamala, hakiki: ${o.reported}.`);
  return `${o.brand}: ${parts.join(" ")} Ingia kuthibitisha malipo: ${o.url}`;
}

/** Digest scope: orders whose delivery time passed, but not ancient history. */
export const DIGEST_DAYS = 14;

/**
 * The automatic evening reminder only covers deliveries from the last two days, and not ones made in the last few
 * hours (nobody should be asked to pay minutes after the food arrived). Older debts are chased by hand from "Malipo".
 */
export const AUTO_MIN_AGE_H = 3;
export const AUTO_MAX_AGE_H = 48;
export function autoWindow(deliveredAt: string | Date | null, now = Date.now()): boolean {
  if (!deliveredAt) return false;
  const h = (now - new Date(deliveredAt).getTime()) / 3600_000;
  return h >= AUTO_MIN_AGE_H && h <= AUTO_MAX_AGE_H;
}
/** Has this time already passed? (kept here so pages need not call Date.now() while rendering) */
export const hasPassed = (iso: string | Date, now = Date.now()) => now > new Date(iso).getTime();

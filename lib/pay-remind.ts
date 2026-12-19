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

/** A customer owes a reminder when a Lipa order was delivered and nothing has been paid or reported yet. */
export const needsReminder = (o: Pick<PayOrder, "status" | "payment_status" | "payment_method">) =>
  o.status === "delivered" && o.payment_method === "lipa" && o.payment_status === "unpaid";

export type Debtor = { customerId: string; name: string; phone: string; total: number; orderId: string };

/** One row per customer (several orders in a cycle are added together; the link points at the first). */
export function groupDebtors(orders: PayOrder[]): Debtor[] {
  const by = new Map<string, Debtor>();
  for (const o of orders) {
    if (!needsReminder(o)) continue;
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
    `Ukimaliza, tuma ujumbe wa malipo hapa: ${o.url} au tuambie umelipa. Kama umeshalipa, puuza ujumbe huu. Asante!`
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

/** Pure helpers for editing an order (no database access, so they are unit-tested). */

export const MAX_PER_ITEM = 20;
export const MAX_PER_ORDER = 30;

export type EditCode =
  | "errItems"
  | "errTooMany"
  | "errCapacity"
  | "errLandmark"
  | "errStale"
  | "errLocked"
  | "errPaid"
  | "errPayPending"
  | "errNotFound"
  | "errNetwork"
  | "errGeneric";

export type ParsedEdit = {
  orderId: string;
  version: number;
  wanted: { itemId: string; qty: number }[];
  /** only present when the form sent the field */
  fields: { office_id?: string | null; delivery_note?: string | null; notes?: string | null };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseEditForm(fd: FormData): { ok: true; value: ParsedEdit } | { ok: false; code: EditCode } {
  const orderId = String(fd.get("order_id") ?? "");
  const version = Number(fd.get("version"));
  if (!UUID_RE.test(orderId) || !Number.isInteger(version) || version < 0) return { ok: false, code: "errGeneric" };

  const wanted: { itemId: string; qty: number }[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("qty_")) continue;
    const qty = Math.floor(Number(v));
    if (qty > 0) wanted.push({ itemId: k.slice(4), qty: Math.min(qty, MAX_PER_ITEM) });
  }
  if (wanted.length === 0) return { ok: false, code: "errItems" };
  if (wanted.reduce((s, l) => s + l.qty, 0) > MAX_PER_ORDER) return { ok: false, code: "errTooMany" };

  const clean = (k: string, max: number) => String(fd.get(k) ?? "").trim().slice(0, max) || null;
  const fields: ParsedEdit["fields"] = {};
  if (fd.has("office_id")) {
    const o = String(fd.get("office_id") ?? "");
    if (o && !UUID_RE.test(o)) return { ok: false, code: "errGeneric" };
    fields.office_id = o || null;
  }
  if (fd.has("delivery_note")) fields.delivery_note = clean("delivery_note", 160);
  if (fd.has("notes")) fields.notes = clean("notes", 300);
  return { ok: true, value: { orderId, version, wanted, fields } };
}

type ExistingLine = { item_id: string; qty: number; unit_price: number };
type MenuLite = { id: string; price: number; active: boolean };

/**
 * Turn the wanted quantities into priced lines. Items already on the order keep the price the customer saw when
 * ordering; newly added items use today's menu price. Items that are off the menu can be kept or reduced, not
 * increased or added. The database re-sums the total from these prices.
 */
export function buildEditLines(
  existing: ExistingLine[],
  menu: MenuLite[],
  wanted: { itemId: string; qty: number }[],
): { ok: true; lines: { item_id: string; qty: number; unit_price: number }[] } | { ok: false; code: EditCode } {
  const old = new Map(existing.map((l) => [l.item_id, l]));
  const cur = new Map(menu.map((m) => [m.id, m]));
  const lines: { item_id: string; qty: number; unit_price: number }[] = [];
  for (const w of wanted) {
    const was = old.get(w.itemId);
    const m = cur.get(w.itemId);
    if (was) {
      if (w.qty > was.qty && !(m && m.active)) return { ok: false, code: "errItems" };
      lines.push({ item_id: w.itemId, qty: w.qty, unit_price: was.unit_price });
    } else {
      if (!m || !m.active) return { ok: false, code: "errItems" };
      lines.push({ item_id: w.itemId, qty: w.qty, unit_price: m.price });
    }
  }
  return { ok: true, lines };
}

/** Can the customer change this order themselves right now? (The database re-checks everything.) */
export function canCustomerEdit(o: {
  status: string;
  payment_status: string;
  beforeCutoff: boolean;
  paymentInFlight: boolean;
}): boolean {
  return o.status === "confirmed" && o.payment_status === "unpaid" && o.beforeCutoff && !o.paymentInFlight;
}

/**
 * Rows for the edit form: every active menu item plus anything already on the order (even if it left the menu).
 * Items on the order show the price the customer was given; new ones show today's price.
 */
export function editItems(
  lines: { item_id: string; qty: number; unit_price: number; menu_items: { name: string } | null }[],
  menu: { id: string; name: string; price: number; active: boolean }[],
): { items: { id: string; name: string; price: number }[]; initialQty: Record<string, number> } {
  const on = new Map(lines.map((l) => [l.item_id, l]));
  const items: { id: string; name: string; price: number }[] = [];
  for (const m of menu) {
    const l = on.get(m.id);
    if (l) items.push({ id: m.id, name: m.name, price: l.unit_price });
    else if (m.active) items.push({ id: m.id, name: m.name, price: m.price });
  }
  for (const l of lines) {
    if (!menu.some((m) => m.id === l.item_id)) items.push({ id: l.item_id, name: l.menu_items?.name ?? "?", price: l.unit_price });
  }
  return { items, initialQty: Object.fromEntries(lines.map((l) => [l.item_id, l.qty])) };
}

export function lineTotal(lines: { qty: number; unit_price: number }[]): number {
  return lines.reduce((s, l) => s + l.qty * l.unit_price, 0);
}

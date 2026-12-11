import { db } from "./supabase";
import { getMenu, getOrder } from "./data";
import { DbUnavailableError, isNetworkMessage } from "./db-error";
import { expireStale } from "./payments-db";
import { buildEditLines, parseEditForm, type EditCode } from "./order-edit";

export type EditResult = { ok: true; orderId: string } | { ok: false; code: EditCode; n?: number };

/** Parse, price and apply an edit. Never throws for an unreachable database: returns errNetwork instead. */
export async function editOrder(fd: FormData, actor: "customer" | "admin"): Promise<EditResult> {
  const parsed = parseEditForm(fd);
  if (!parsed.ok) return parsed;
  const p = parsed.value;
  try {
    const order = await getOrder(p.orderId);
    if (!order) return { ok: false, code: "errNotFound" };
    // A payment prompt nobody answered for 3+ minutes is expired, so it must not block the edit.
    await expireStale(p.orderId);
    const menu = await getMenu(false);
    const built = buildEditLines(
      order.order_lines.map((l) => ({ item_id: l.item_id, qty: l.qty, unit_price: l.unit_price })),
      menu,
      p.wanted,
    );
    if (!built.ok) return built;

    const { data, error } = await db().rpc("update_order_atomic", {
      p_order: p.orderId,
      p_actor: actor,
      p_expected_version: p.version,
      p_fields: p.fields,
      p_lines: built.lines,
    });
    if (error) return { ok: false, code: isNetworkMessage(error.message) ? "errNetwork" : "errGeneric" };
    const r = data as { ok?: boolean; code?: EditCode; left?: number } | null;
    if (!r?.ok) return { ok: false, code: r?.code ?? "errGeneric", n: r?.left };
    return { ok: true, orderId: p.orderId };
  } catch (e) {
    if (e instanceof DbUnavailableError) return { ok: false, code: "errNetwork" };
    throw e;
  }
}

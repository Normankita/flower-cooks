import { db } from "./supabase";
import { getCycle, getOrder } from "./data";
import { cookAlertText, deliveryWhen, lateAcceptedText, lateDeclinedText, shouldAlertCook } from "./late";
import { normalizePhone } from "./phone";
import { sendSms, smsConfigured } from "./sms";

const brand = () => process.env.NEXT_PUBLIC_BRAND ?? "Biriani ya Ijumaa";
const site = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/$/, "");

/** The cook's number for alerts (env COOK_PHONE). Null when unset/invalid: alerts are then simply skipped. */
export const cookPhone = () => normalizePhone(process.env.COOK_PHONE ?? "");

/**
 * Tell the cook a late request arrived. Never throws (a failed alert must not fail the customer's order).
 * A burst is one SMS: if another request was already waiting and created in the last 20 minutes, she was just told.
 */
export async function alertCookOfLateRequest(orderId: string): Promise<"sent" | "skipped" | "failed"> {
  try {
    const to = cookPhone();
    if (!to || !smsConfigured()) return "skipped";
    const order = await getOrder(orderId);
    if (!order || order.status !== "late_request") return "skipped";

    const { data, error } = await db().from("orders").select("id,created_at").eq("cycle_id", order.cycle_id).eq("status", "late_request");
    if (error) return "failed";
    const waiting = (data ?? []) as { id: string; created_at: string }[];
    if (!shouldAlertCook(waiting.filter((o) => o.id !== orderId).map((o) => o.created_at))) return "skipped";

    const text = cookAlertText({
      brand: brand(),
      name: (order.customers?.name ?? "Mteja").split(" ")[0],
      portions: order.order_lines.reduce((s, l) => s + l.qty, 0),
      pending: waiting.length,
      url: `${site()}/admin/orders`,
    });
    const r = await sendSms(to, text, `fc-late-${orderId.slice(0, 8)}`);
    return r.ok ? "sent" : "failed";
  } catch (e) {
    console.error("alertCookOfLateRequest:", e instanceof Error ? e.message : e);
    return "failed";
  }
}

export type NoticeResult = "sent" | "already" | "no-sms" | "failed";

/**
 * Answer a late request by SMS (accepted / declined). Claims a message_log row BEFORE sending, so pressing the button
 * twice, or two cooks pressing it, can never send the same answer twice. Never throws.
 */
export async function notifyLateDecision(orderId: string, decision: "ok" | "no"): Promise<NoticeResult> {
  try {
    if (!smsConfigured()) return "no-sms";
    const order = await getOrder(orderId);
    const cust = order?.customers;
    if (!order || !cust) return "failed";
    const cycle = await getCycle(order.cycle_id);
    if (!cycle) return "failed";

    const name = cust.name.split(" ")[0];
    const text =
      decision === "ok"
        ? lateAcceptedText({ brand: brand(), name, when: deliveryWhen(cycle.delivery_at) })
        : lateDeclinedText({ brand: brand(), name });

    const sb = db();
    const kind = decision === "ok" ? "late_ok" : "late_no";
    // a previous failed attempt may be retried; a sent one blocks (unique index)
    await sb.from("message_log").delete().eq("cycle_id", cycle.id).eq("customer_id", cust.id).eq("channel", "sms").eq("kind", kind).eq("status", "failed");
    const ins = await sb.from("message_log").insert({ cycle_id: cycle.id, customer_id: cust.id, channel: "sms", kind, status: "queued" }).select("id").single();
    if (ins.error?.code === "23505") return "already";
    if (ins.error || !ins.data) return "failed";

    const r = await sendSms(cust.phone, text, `fc-${kind}-${String(ins.data.id).slice(0, 8)}`);
    if (r.ok) {
      await sb.from("message_log").update({ status: "sent", provider_ref: r.ref }).eq("id", ins.data.id);
      return "sent";
    }
    await sb.from("message_log").update({ status: "failed", error: r.error.slice(0, 200) }).eq("id", ins.data.id);
    return "failed";
  } catch (e) {
    console.error("notifyLateDecision:", e instanceof Error ? e.message : e);
    return "failed";
  }
}

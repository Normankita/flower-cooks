import { db } from "./supabase";
import { getCycle, getOrders, getRecentCycles, must } from "./data";
import { cookPhone } from "./late-db";
import { autoWindow, cookDigestText, DIGEST_DAYS, groupDebtors, payReminderText, type Debtor, type PayOrder } from "./pay-remind";
import { smsSegments } from "./reminders";
import { payAutoEnabled } from "./settings-db";
import { sendSms, smsConfigured } from "./sms";
import type { Cycle, Order } from "./types";

const brand = () => process.env.NEXT_PUBLIC_BRAND ?? "Biriani ya Ijumaa";
const site = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/$/, "");
const STALE_QUEUED_MS = 10 * 60_000;
const MAX_PER_SEND = 100;

export const toPayOrder = (o: Order): PayOrder => ({
  id: o.id,
  customer_id: o.customers?.id ?? "",
  name: o.customers?.name ?? "",
  phone: o.customers?.phone ?? "",
  total: o.total,
  status: o.status,
  payment_status: o.payment_status,
  payment_method: o.payment_method,
});

const textFor = (cycle: Cycle, d: Debtor, account: string | null) =>
  payReminderText({
    brand: brand(),
    name: d.name.split(" ")[0],
    amount: d.total,
    namba: (cycle.lipa_namba ?? "").trim(),
    account,
    url: `${site()}/order/${d.orderId}`,
  });

export type DebtorRow = Debtor & { text: string; sent: boolean };

/** Customers the cook can remind for this cycle (delivered, Lipa or cash, still unpaid), with their text and whether one was already sent. */
export async function reminderRows(cycle: Cycle, orders: Order[]): Promise<DebtorRow[]> {
  // An older cycle may predate the account name being saved in Settings: use the most recent one that has it.
  let account = (cycle.lipa_name ?? "").trim() || null;
  if (!account) {
    const r = await db().from("cycles").select("lipa_name").not("lipa_name", "is", null).neq("lipa_name", "").order("created_at", { ascending: false }).limit(1);
    account = (((r.data ?? []) as { lipa_name: string }[])[0]?.lipa_name ?? "").trim() || null;
  }
  const debtors = groupDebtors(orders.map(toPayOrder).filter((o) => o.customer_id), Date.now() > new Date(cycle.delivery_at).getTime());
  if (debtors.length === 0) return [];
  const { data, error } = await db().from("message_log").select("customer_id,status,created_at").eq("cycle_id", cycle.id).eq("channel", "sms").eq("kind", "pay");
  const logged = new Set(
    (error ? [] : ((data ?? []) as { customer_id: string; status: string; created_at: string }[]))
      .filter((r) => r.status === "sent" || (r.status === "queued" && Date.now() - new Date(r.created_at).getTime() < STALE_QUEUED_MS))
      .map((r) => r.customer_id),
  );
  return debtors.map((d) => ({ ...d, text: textFor(cycle, d, account), sent: logged.has(d.customerId) }));
}

export type PaySendSummary = { ok: boolean; reason?: string; sent: number; failed: number; skipped: number; segments: number };

/**
 * Send the reminder to the customers the cook ticked. The list is only a request: each id is re-checked on the server
 * (must still be delivered + Lipa + unpaid, no reminder sent yet), and a log row is claimed BEFORE sending, so a double
 * tap or two devices can never text anyone twice.
 */
export async function sendPayReminders(cycleId: string, customerIds: string[]): Promise<PaySendSummary> {
  const zero = { sent: 0, failed: 0, skipped: 0, segments: 0 };
  if (!smsConfigured()) return { ok: false, reason: "SMS haijawekwa.", ...zero };
  if (!site()) return { ok: false, reason: "NEXT_PUBLIC_SITE_URL haijawekwa.", ...zero };
  const cycle = await getCycle(cycleId);
  if (!cycle) return { ok: false, reason: "Mzunguko haupatikani.", ...zero };
  if (!(cycle.lipa_namba ?? "").trim()) return { ok: false, reason: "Weka Lipa Namba ya mzunguko huu kwanza (Mipangilio).", ...zero };

  const rows = await reminderRows(cycle, await getOrders(cycle.id));
  const want = new Set(customerIds);
  const todo = rows.filter((r) => want.has(r.customerId) && !r.sent).slice(0, MAX_PER_SEND);
  const skipped = customerIds.length - todo.length;
  if (todo.length === 0) return { ok: true, ...zero, skipped };

  const sb = db();
  await sb.from("message_log").delete().eq("cycle_id", cycle.id).eq("channel", "sms").eq("kind", "pay").eq("status", "failed");
  await sb.from("message_log").delete().eq("cycle_id", cycle.id).eq("channel", "sms").eq("kind", "pay").eq("status", "queued").lt("created_at", new Date(Date.now() - STALE_QUEUED_MS).toISOString());

  let sent = 0;
  let failed = 0;
  let segments = 0;
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(
      todo.slice(i, i + 5).map(async (d) => {
        const ins = await sb.from("message_log").insert({ cycle_id: cycle.id, customer_id: d.customerId, channel: "sms", kind: "pay", status: "queued" }).select("id").single();
        if (ins.error?.code === "23505") return; // another press already claimed this customer
        if (ins.error || !ins.data) {
          failed++;
          return;
        }
        const r = await sendSms(d.phone, d.text, `fc-pay-${String(ins.data.id).slice(0, 8)}`);
        if (r.ok) {
          sent++;
          segments += smsSegments(d.text).segments;
          await sb.from("message_log").update({ status: "sent", provider_ref: r.ref }).eq("id", ins.data.id);
        } else {
          failed++;
          await sb.from("message_log").update({ status: "failed", error: r.error.slice(0, 200) }).eq("id", ins.data.id);
        }
      }),
    );
  }
  return { ok: true, sent, failed, skipped, segments };
}

/* ---------- the cook's daily summary ---------- */

type DigestRow = { id: string; status: string; payment_status: string; total: number; customers: { id: string; name: string } | null; cycles: { delivery_at: string } | null };

/** Everyone who still owes (or has reported a payment awaiting the cook's check) from deliveries in the last two weeks. */
export async function paymentDigest(now = Date.now()): Promise<{ unpaid: { name: string; total: number }[]; reported: number }> {
  const since = new Date(now - DIGEST_DAYS * 86400_000).toISOString();
  const res = await db()
    .from("orders")
    .select("id,status,payment_status,total,customers(id,name),cycles!inner(delivery_at)")
    .in("status", ["confirmed", "delivered"])
    .in("payment_status", ["unpaid", "reported"])
    .lt("cycles.delivery_at", new Date(now).toISOString())
    .gt("cycles.delivery_at", since);
  const rows = (must(res, "paymentDigest") as unknown as DigestRow[] | null) ?? [];
  const by = new Map<string, { name: string; total: number }>();
  let reported = 0;
  for (const r of rows) {
    if (r.payment_status === "reported") {
      reported++;
      continue;
    }
    const key = r.customers?.id ?? r.id;
    const cur = by.get(key);
    if (cur) cur.total += r.total;
    else by.set(key, { name: r.customers?.name ?? "Mteja", total: r.total });
  }
  return { unpaid: [...by.values()], reported };
}

export type DigestResult = { ok: boolean; reason?: string; sent: boolean; text?: string };

/** SMS the cook today's summary. Sends nothing (and says so) when no one is waiting. `dry` only returns the text. */
export async function sendCookDigest(opts: { dry?: boolean } = {}): Promise<DigestResult> {
  const to = cookPhone();
  if (!to) return { ok: false, reason: "COOK_PHONE haijawekwa.", sent: false };
  if (!opts.dry && !smsConfigured()) return { ok: false, reason: "SMS haijawekwa.", sent: false };
  const d = await paymentDigest();
  const text = cookDigestText({ brand: brand(), unpaid: d.unpaid, reported: d.reported, url: `${site()}/admin/payments` });
  if (!text) return { ok: true, sent: false, reason: "Hakuna anayesubiriwa." };
  if (opts.dry) return { ok: true, sent: false, text };
  const r = await sendSms(to, text, `fc-digest-${new Date().toISOString().slice(0, 10)}`);
  return r.ok ? { ok: true, sent: true, text } : { ok: false, sent: false, reason: r.error, text };
}

export type OwingCycle = { id: string; title: string; unpaid: number; reported: number; total: number };

/** Cycles (most recent first) that still have unpaid or reported-but-unconfirmed orders, so none gets forgotten. */
export async function owingByCycle(): Promise<OwingCycle[]> {
  const res = await db()
    .from("orders")
    .select("cycle_id,status,payment_status,total,cycles!inner(id,title,delivery_at)")
    .in("status", ["confirmed", "delivered"])
    .in("payment_status", ["unpaid", "reported"])
    .lt("cycles.delivery_at", new Date().toISOString());
  const rows = (must(res, "owingByCycle") as unknown as { payment_status: string; total: number; cycles: { id: string; title: string; delivery_at: string } }[] | null) ?? [];
  const by = new Map<string, OwingCycle & { at: string }>();
  for (const r of rows) {
    const cur = by.get(r.cycles.id) ?? { id: r.cycles.id, title: r.cycles.title, unpaid: 0, reported: 0, total: 0, at: r.cycles.delivery_at };
    if (r.payment_status === "reported") cur.reported++;
    else {
      cur.unpaid++;
      cur.total += r.total;
    }
    by.set(r.cycles.id, cur);
  }
  return [...by.values()].sort((a, b) => b.at.localeCompare(a.at)).map((c) => ({ id: c.id, title: c.title, unpaid: c.unpaid, reported: c.reported, total: c.total }));
}
export type AutoPaySummary = { ok: boolean; reason?: string; dry: boolean; planned: number; sent: number; failed: number; sample?: string };

/**
 * Evening reminder, sent by the scheduler: customers whose Lipa order was delivered 3-48 hours ago and is still unpaid
 * (not "reported" either). Same safeguards as the manual button: once per customer per cycle (a manual reminder counts),
 * re-checked server-side, claimed before sending. The cook switches it off in Settings (app_settings); env PAY_AUTO_REMIND=0 is an emergency override.
 */
export async function autoPayReminders(opts: { dry?: boolean } = {}): Promise<AutoPaySummary> {
  const dry = !!opts.dry;
  const base = { dry, planned: 0, sent: 0, failed: 0 };
  if (!(await payAutoEnabled())) return { ok: true, reason: "Ukumbusho wa kiotomatiki umezimwa (Mipangilio).", ...base };
  if (!dry && !smsConfigured()) return { ok: false, reason: "SMS haijawekwa.", ...base };

  const now = Date.now();
  let planned = 0;
  let sent = 0;
  let failed = 0;
  let sample: string | undefined;
  for (const cycle of await getRecentCycles(4)) {
    if (!(cycle.lipa_namba ?? "").trim()) continue;
    const orders = (await getOrders(cycle.id)).filter((o) => autoWindow(o.delivered_at, now));
    const todo = (await reminderRows(cycle, orders)).filter((r) => !r.sent);
    if (todo.length === 0) continue;
    planned += todo.length;
    sample ??= todo[0].text;
    if (dry) continue;
    const r = await sendPayReminders(cycle.id, todo.map((t) => t.customerId));
    sent += r.sent;
    failed += r.failed;
  }
  return { ok: true, dry, planned, sent, failed, sample };
}
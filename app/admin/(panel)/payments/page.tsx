import Link from "next/link";
import CycleSwitcher from "@/components/CycleSwitcher";
import PayReminder from "@/components/PayReminder";
import SmsReconcile from "@/components/SmsReconcile";
import SubmitButton from "@/components/SubmitButton";
import ToastForm from "@/components/ToastForm";
import { getOrders, getRecentCycles, selectCycle } from "@/lib/data";
import { hasPassed } from "@/lib/pay-remind";
import { payAutoEnabled } from "@/lib/settings-db";
import { owingByCycle, reminderRows } from "@/lib/pay-remind-db";
import { displayPhone } from "@/lib/phone";
import { smsConfigured } from "@/lib/sms";
import { tzs } from "@/lib/time";
import type { Order } from "@/lib/types";
import { setPayment } from "../../actions";

export const dynamic = "force-dynamic";

const live = (o: Order) => o.status === "confirmed" || o.status === "delivered";

function PayRow({ o, paid }: { o: Order; paid: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-(--glass) p-2">
      <div className="text-sm">
        <div className="font-medium">{o.customers?.name}</div>
        <a className="text-xs text-orange-700 underline" href={`tel:+${o.customers?.phone}`}>{displayPhone(o.customers?.phone ?? "")}</a>
        <span className="ml-2 text-xs text-stone-500">{o.payment_method === "lipa" ? "Lipa" : "Cash"}</span>
        {o.payment_ref && <span className="ml-2 rounded bg-stone-100 px-1.5 py-0.5 font-mono text-xs">{o.payment_ref}</span>}
      </div>
      <div className="flex items-center gap-2">
        <b>{tzs(o.total)}</b>
        <ToastForm action={setPayment} success={paid ? "Malipo yametenguliwa" : "Malipo yamehifadhiwa ✓"}>
          <input type="hidden" name="order_id" value={o.id} />
          {paid ? (
            <SubmitButton className="btn-ghost btn-sm">Tengua</SubmitButton>
          ) : (
            <>
              <input type="hidden" name="paid" value="1" />
              <SubmitButton className="btn-green btn-sm">Amelipa ✓</SubmitButton>
            </>
          )}
        </ToastForm>
      </div>
    </div>
  );
}

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const picked = (await searchParams).c;
  const owing = await owingByCycle();
  // With no cycle chosen, open the most recent one that still has money to chase (the current cycle may be brand new and empty).
  const cycle = await selectCycle(picked ?? owing[0]?.id);
  if (!cycle) return <p className="card">Hakuna mzunguko.</p>;
  const [all, cycles] = await Promise.all([getOrders(cycle.id), getRecentCycles()]);
  const others = owing.filter((o) => o.id !== cycle.id);
  const orders = all.filter(live);
  const unpaid = orders.filter((o) => o.payment_status === "unpaid");
  const reported = orders.filter((o) => o.payment_status === "reported");
  const paid = orders.filter((o) => o.payment_status === "paid");
  const sum = (l: Order[]) => l.reduce((s, o) => s + o.total, 0);
  const rows = await reminderRows(cycle, all);
  const auto = await payAutoEnabled();
  const undelivered = hasPassed(cycle.delivery_at) ? 0 : unpaid.filter((o) => o.status === "confirmed" && o.payment_method === "lipa").length;

  return (
    <div className="space-y-4">
      <CycleSwitcher cycles={cycles} current={cycle.id} />
      {others.length > 0 && (
        <section className="card space-y-1 text-sm">
          <h2 className="font-semibold text-red-800">Bado hawajalipa kwenye mizunguko mingine</h2>
          {others.map((o) => (
            <Link key={o.id} href={`/admin/payments?c=${o.id}`} className="flex flex-wrap justify-between gap-2 underline">
              <span>{o.title}</span>
              <span>{o.unpaid > 0 ? `${o.unpaid} hawajalipa (${tzs(o.total)})` : ""}{o.unpaid > 0 && o.reported > 0 ? " · " : ""}{o.reported > 0 ? `${o.reported} wametaja muamala` : ""}</span>
            </Link>
          ))}
        </section>
      )}
      <div className="grid grid-cols-3 gap-2 text-center text-sm">
        <div className="card"><div className="text-xs text-green-700">Imelipwa ({paid.length})</div><b>{tzs(sum(paid))}</b></div>
        <div className="card"><div className="text-xs text-amber-700">Imetajwa ({reported.length})</div><b>{tzs(sum(reported))}</b></div>
        <div className="card"><div className="text-xs text-red-700">Hayajalipwa ({unpaid.length})</div><b>{tzs(sum(unpaid))}</b></div>
      </div>

      <section className="card space-y-2">
        <h2 className="font-semibold">📩 Kumbusha wasiolipa</h2>
        <p className="text-xs text-stone-500">
          Ujumbe wa heshima wenye kiasi, Selcom Lipa Namba {cycle.lipa_namba ?? "(haijawekwa)"} na kiungo cha kutuma ujumbe wa malipo. Wanaoonekana ni wenye oda ya Lipa ambao hawajalipa na muda wa kuletwa umepita.
          Ondoa tiki kwa yeyote ambaye tayari amelipa. Kila mtu hutumiwa mara moja kwa mzunguko.
        </p>
        <p className="text-xs text-stone-500">
          Ukumbusho wa kiotomatiki (saa 2 usiku): <b className={auto ? "text-green-700" : "text-stone-700"}>{auto ? "umewashwa" : "umezimwa"}</b> ·{" "}
          <Link href="/admin/settings" className="underline">badilisha kwenye Mipangilio</Link>
        </p>
        {!cycle.lipa_namba && <p className="text-sm text-red-700">Weka Lipa Namba ya mzunguko huu kwenye Mipangilio kwanza.</p>}
        {undelivered > 0 && <p className="text-xs text-stone-500">Oda {undelivered} za Lipa bado hazijafika siku ya kuletwa, hazipo kwenye orodha hii.</p>}
        <PayReminder cycleId={cycle.id} rows={rows} smsReady={smsConfigured() && !!cycle.lipa_namba} />
      </section>

      {reported.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-amber-800">Muamala umetajwa, hakiki ({reported.length})</h2>
          {reported.map((o) => <PayRow key={o.id} o={o} paid={false} />)}
        </section>
      )}
      <SmsReconcile waiting={reported.length} />

      <section className="space-y-2">
        <h2 className="font-semibold text-red-800">Hawajalipa ({unpaid.length})</h2>
        {unpaid.length === 0 && <p className="text-sm text-stone-500">Wote wamelipa 🎉</p>}
        {unpaid.map((o) => <PayRow key={o.id} o={o} paid={false} />)}
      </section>

      <details className="space-y-2">
        <summary className="cursor-pointer font-semibold text-green-800">Waliolipa ({paid.length})</summary>
        <div className="mt-2 space-y-2">{paid.map((o) => <PayRow key={o.id} o={o} paid />)}</div>
      </details>
      <Link href="/admin" className="text-sm text-orange-700 underline">← Rudi Muhtasari</Link>
    </div>
  );
}

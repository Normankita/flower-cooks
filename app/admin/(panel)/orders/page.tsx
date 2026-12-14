import Link from "next/link";
import CycleSwitcher from "@/components/CycleSwitcher";
import SubmitButton from "@/components/SubmitButton";
import ToastForm from "@/components/ToastForm";
import EditOrder from "@/components/EditOrder";
import { getMenu, getOffices, getOrders, getRecentCycles, selectCycle } from "@/lib/data";
import { editItems } from "@/lib/order-edit";
import { displayPhone } from "@/lib/phone";
import HomeStop from "@/components/HomeStop";
import SmsReconcile from "@/components/SmsReconcile";
import type { LatLng } from "@/lib/geo";
import { checkCustomerMessage } from "@/lib/sms-match";
import { linesText, placeName } from "@/lib/summary";
import { tzs } from "@/lib/time";
import type { MenuItem, Office, Order } from "@/lib/types";
import { editOrderAdmin, setOrderStatus, setPayment } from "../../actions";

const statusBadge: Record<string, [string, string]> = {
  confirmed: ["Imekubaliwa", "bg-blue-100 text-blue-800"],
  late_request: ["Ombi la ziada", "bg-orange-100 text-orange-800"],
  declined: ["Imekataliwa", "bg-stone-200 text-stone-700"],
  cancelled: ["Imeghairiwa", "bg-stone-200 text-stone-700"],
  delivered: ["Imeletwa", "bg-green-100 text-green-800"],
};
const payBadge: Record<string, [string, string]> = {
  unpaid: ["Haijalipwa", "bg-red-100 text-red-800"],
  reported: ["Muamala umetajwa", "bg-amber-100 text-amber-800"],
  paid: ["Imelipwa", "bg-green-100 text-green-800"],
};

const statusToast: Record<string, string> = {
  confirmed: "Oda imekubaliwa ✓ (mteja ametumiwa SMS)",
  declined: "Oda imekataliwa (mteja ametumiwa SMS)",
  delivered: "Imewekwa kuwa imeletwa ✓",
  cancelled: "Oda imeghairiwa",
};

function StatusBtn({ id, status, label, cls, confirmText }: { id: string; status: string; label: string; cls: string; confirmText?: string }) {
  return (
    <ToastForm action={setOrderStatus} success={statusToast[status]} confirmText={confirmText}>
      <input type="hidden" name="order_id" value={id} />
      <input type="hidden" name="status" value={status} />
      <SubmitButton className={cls}>{label}</SubmitButton>
    </ToastForm>
  );
}

type Ctx = { menu: MenuItem[]; offices: Office[]; left: number };

function Row({ o, kitchen, lipa, menu, offices, left }: { o: Order; kitchen: LatLng | null; lipa: string | null } & Ctx) {
  const qty = o.order_lines.reduce((s, l) => s + l.qty, 0);
  const [sl, sc] = statusBadge[o.status];
  const [pl, pc] = payBadge[o.payment_status];
  const dead = o.status === "declined" || o.status === "cancelled";
  return (
    <div className={`card space-y-2 ${dead ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-semibold">
            {o.customers?.name}
            {o.standing_id && <span className="badge ml-2 bg-blue-100 text-blue-800">🔁 Kila wiki</span>}
          </div>
          <a className="text-sm text-orange-700 underline" href={`tel:+${o.customers?.phone}`}>{displayPhone(o.customers?.phone ?? "")}</a>
          <div className="text-sm text-stone-600">{placeName(o)}{o.delivery_note ? ` · ${o.delivery_note}` : ""}</div>
        </div>
        <div className="text-right">
          <div className="font-bold">{tzs(o.total)}</div>
          <span className={`badge ${sc}`}>{sl}</span>
        </div>
      </div>
      <div className="text-sm">{linesText(o)}</div>
      {o.delivery_type === "home" && !dead && <HomeStop o={o} kitchen={kitchen} />}
      {o.notes &&<div className="text-sm italic text-stone-600">“{o.notes}”</div>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={`badge ${pc}`}>{pl}</span>
        <span className="text-stone-500">{o.payment_method === "lipa" ? "Lipa Namba" : "Cash"}</span>
        {o.payment_ref && <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-xs">{o.payment_ref}</span>}
      </div>
      {o.payment_msg && (() => {
        const c = checkCustomerMessage(o.payment_msg, o.total, lipa);
        return (
          <details className="rounded-xl bg-(--glass) p-2 text-sm">
            <summary className="cursor-pointer">
              📩 Ujumbe wa mteja{" "}
              <span className={c.amountOk ? "text-green-700" : "text-amber-700"}>{c.amountOk ? "✅ kiasi kinalingana" : "⚠️ kiasi hakionekani"}</span>{" · "}
              <span className={c.lipaSeen ? "text-green-700" : "text-amber-700"}>{c.lipaSeen ? "✅ Lipa Namba inaonekana" : "⚠️ Lipa Namba haionekani"}</span>
            </summary>
            <p className="mt-2 whitespace-pre-wrap rounded-lg bg-stone-50 p-2 text-xs text-stone-700">{o.payment_msg}</p>
          </details>
        );
      })()}
      {(o.status === "confirmed" || o.status === "late_request") && o.payment_status === "paid" && (
        <p className="text-xs text-stone-500">Kubadilisha oda hii: bonyeza “Tengua malipo” kwanza.</p>
      )}
      {(o.status === "confirmed" || o.status === "late_request") && o.payment_status !== "paid" && (
        <EditOrder
          action={editOrderAdmin}
          orderId={o.id}
          version={o.version}
          lang="sw"
          {...editItems(o.order_lines, menu)}
          offices={o.delivery_type === "home" ? null : offices}
          officeId={o.offices?.id ?? null}
          note={o.delivery_note}
          notes={o.notes}
          noteRequired={o.delivery_type === "home"}
          warning={o.payment_status === "reported" ? "Mteja ametaja muamala. Kibadilisha jumla, hakikisha kiasi alicholipa bado kinalingana." : undefined}
          labels={{
            open: "✏️ Hariri", save: "Hifadhi", saved: "Oda imebadilishwa ✓", close: "Funga", total: "Jumla mpya",
            office: "Ofisi", note: "Maelezo ya kuleta", notes: "Maombi mengine", error: "Imeshindikana. Jaribu tena.",
          }}
        />
      )}
      {!dead && (
        <div className="flex flex-wrap gap-2 pt-1">
          {o.status === "late_request" && (
            <>
              <StatusBtn
                id={o.id}
                status="confirmed"
                label="Kubali"
                cls="btn-green"
                confirmText={`Mteja atatumiwa SMS kuwa ombi limekubaliwa.${qty > left ? ` Umebakiza biriani ${Math.max(left, 0)} tu, ombi hili ni ${qty}. Kubali hata hivyo?` : " Endelea?"}`}
              />
              <StatusBtn id={o.id} status="declined" label="Kataa" cls="btn-red" confirmText="Mteja atatumiwa SMS ya heshima kuwa hatuwezi kupokea ombi lake. Endelea?" />
            </>
          )}
          {o.status === "confirmed" && <StatusBtn id={o.id} status="delivered" label="Imeletwa" cls="btn-green" />}
          {o.status !== "late_request" && (
            <ToastForm action={setPayment} success={o.payment_status === "paid" ? "Malipo yametenguliwa" : "Malipo yamehifadhiwa ✓"} className="flex gap-2">
              <input type="hidden" name="order_id" value={o.id} />
              {o.payment_status === "paid" ? (
                <SubmitButton className="btn-red">Tengua malipo</SubmitButton>
              ) : (
                <>
                  <input type="hidden" name="paid" value="1" />
                  <SubmitButton className="btn-green">Amelipa ✓</SubmitButton>
                </>
              )}
            </ToastForm>
          )}
          {o.status === "confirmed" && <StatusBtn id={o.id} status="cancelled" label="Ghairi" cls="btn-red" />}
        </div>
      )}
    </div>
  );
}

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const cycle = await selectCycle((await searchParams).c);
  if (!cycle) return <p className="card">Hakuna mzunguko.</p>;
  const [orders, cycles, menu, offices] = await Promise.all([getOrders(cycle.id), getRecentCycles(), getMenu(false), getOffices()]);
  const taken = orders.filter((o) => o.status === "confirmed" || o.status === "delivered").reduce((s, o) => s + o.order_lines.reduce((x, l) => x + l.qty, 0), 0);
  const ctx = { menu, offices, left: cycle.capacity - taken };
  const kitchen: LatLng | null =
    cycle.kitchen_lat != null && cycle.kitchen_lng != null ? { lat: Number(cycle.kitchen_lat), lng: Number(cycle.kitchen_lng) } : null;
  const late = orders.filter((o) => o.status === "late_request");
  const rest = orders.filter((o) => o.status !== "late_request");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CycleSwitcher cycles={cycles} current={cycle.id} />
        <Link href="/admin/orders/new" className="btn btn-sm">+ Weka oda (simu/WhatsApp)</Link>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-stone-500">Pakua (CSV/Excel):</span>
        <a href={`/admin/export/orders?c=${cycle.id}`} download className="btn-ghost btn-sm">⬇️ Mzunguko huu</a>
        <a href="/admin/export/orders" download className="btn-ghost btn-sm">⬇️ Oda zote</a>
      </div>
      <SmsReconcile waiting={orders.filter((o) => o.payment_status === "reported" && (o.status === "confirmed" || o.status === "delivered")).length} />
      {late.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-orange-800">Maombi ya ziada ({late.length})</h2>
          {late.map((o) => <Row key={`${o.id}-${o.version}`} o={o} kitchen={kitchen} lipa={cycle.lipa_namba} {...ctx} />)}
        </section>
      )}
      <section className="space-y-2">
        <h2 className="font-semibold">Oda ({rest.length})</h2>
        {rest.length === 0 && <p className="text-sm text-stone-500">Hakuna oda bado.</p>}
        {rest.map((o) => <Row key={`${o.id}-${o.version}`} o={o} kitchen={kitchen} lipa={cycle.lipa_namba} {...ctx} />)}
      </section>
    </div>
  );
}

import Link from "next/link";
import ChannelLink from "@/components/ChannelLink";
import CopyValue from "@/components/CopyValue";
import PayByPhone from "@/components/PayByPhone";
import QrToggle from "@/components/QrToggle";
import SubmitButton from "@/components/SubmitButton";
import StaffLink from "@/components/StaffLink";
import SuccessMark from "@/components/SuccessMark";
import ToastForm from "@/components/ToastForm";
import { payByPhoneEnabled } from "@/lib/azampay";
import EditOrder from "@/components/EditOrder";
import { getCycle, getMenu, getOffices, getOrder } from "@/lib/data";
import { canCustomerEdit, editItems } from "@/lib/order-edit";
import { fill, getLang, strings } from "@/lib/i18n";
import { detectNetwork } from "@/lib/mobile-network";
import { activePending, ageMs, getOrderPayments } from "@/lib/payments-db";
import { displayPhone } from "@/lib/phone";
import { tzs } from "@/lib/time";
import { getStandingForCustomer } from "@/lib/standing-db";
import { cancelOrder, editOrderCustomer, makeStandingOrder, reportPayment } from "@/app/actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // the pay-by-phone action waits on AzamPay, which can take ~30 s

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { id } = await params;
  const lang = getLang((await searchParams).lang);
  const t = strings(lang);
  const isUuid = /^[0-9a-f-]{36}$/i.test(id);
  const order = isUuid ? await getOrder(id) : null;
  if (!order) return <main className="p-6">{t.notFound}</main>;

  const cycle = await getCycle(order.cycle_id);
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const wa = process.env.NEXT_PUBLIC_WHATSAPP; // e.g. 255712345678
  const beforeCutoff = cycle ? new Date() < new Date(cycle.closes_at) : false;
  const canCancel =
    beforeCutoff && (order.status === "confirmed" || order.status === "late_request") && order.payment_status !== "paid";
  const showPay =
    order.payment_method === "lipa" &&
    (order.status === "confirmed" || order.status === "delivered") &&
    order.payment_status !== "paid";

  // Pay-by-phone (AzamPay): offered when configured. If the payments table can't be read we simply fall back to the
  // manual Lipa Namba flow instead of breaking the page.
  let payByPhone = false;
  let waitingAgeMs: number | null = null;
  let lastStatus: "failed" | "expired" | null = null;
  if (showPay && payByPhoneEnabled()) {
    try {
      const pays = await getOrderPayments(order.id);
      payByPhone = true;
      const active = activePending(pays);
      if (active) waitingAgeMs = ageMs(active);
      else if (pays[0]) lastStatus = pays[0].status === "failed" ? "failed" : pays[0].status === "success" ? null : "expired";
    } catch (e) {
      console.error("order page: payments unavailable, using manual flow:", e instanceof Error ? e.message : e);
    }
  }

  // Editing: the customer may change an untouched order before the cutoff; anything else is "call us".
  // The payment check is read directly (not only when pay-by-phone is on) so a prompt in flight always blocks it.
  const callToEdit = (order.status === "confirmed" || order.status === "late_request") && order.payment_status !== "paid";
  let editable = false;
  let editData: { items: { id: string; name: string; price: number }[]; initialQty: Record<string, number>; offices: { id: string; name: string }[] } | null = null;
  if (order.status === "confirmed" && order.payment_status === "unpaid" && beforeCutoff) {
    try {
      const inFlight = payByPhoneEnabled() ? !!activePending(await getOrderPayments(order.id)) : false;
      editable = canCustomerEdit({ status: order.status, payment_status: order.payment_status, beforeCutoff, paymentInFlight: inFlight });
      if (editable) {
        const [menu, offices] = await Promise.all([getMenu(false), getOffices()]);
        editData = { ...editItems(order.order_lines, menu), offices };
      }
    } catch {
      editable = false; // if anything can't be read, fall back to "call us" rather than showing a form that may fail
    }
  }

  // Weekly ("every week") orders: offered for confirmed/delivered OFFICE orders. If the table isn't there yet, hide it.
  const canStand = order.delivery_type === "office" && (order.status === "confirmed" || order.status === "delivered") && !!order.customers;
  let standing: { token: string; active: boolean } | null = null;
  let standOk = canStand;
  if (canStand && order.customers) {
    try {
      standing = await getStandingForCustomer(order.customers.id);
    } catch {
      standOk = false;
    }
  }

  // The QR image belongs to ONE Lipa Namba (LIPA_QR_NUMBER). If the cook switches the cycle to another number, the QR
  // is hidden automatically so nobody can scan a QR that pays the wrong account.
  const showQr = !!cycle?.lipa_namba && !!process.env.LIPA_QR_NUMBER && cycle.lipa_namba.replace(/\D/g, "") === process.env.LIPA_QR_NUMBER.replace(/\D/g, "");

  const banner =
    order.status === "late_request" ? t.lateReceived
    : order.status === "declined" ? t.declined
    : order.status === "cancelled" ? t.cancelled
    : order.status === "delivered" ? t.delivered
    : t.orderReceived;
  const good = order.status === "confirmed" || order.status === "delivered" || order.status === "late_request";

  const hidden = (
    <>
      <input type="hidden" name="order_id" value={order.id} />
      <input type="hidden" name="lang" value={lang} />
    </>
  );

  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 py-6">
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        {good && <SuccessMark />}
        <h1 className="text-2xl font-extrabold text-orange-800">
          {fill(t.thanks, { name: order.customers?.name.split(" ")[0] ?? "" })}
        </h1>
        <p className="text-stone-700">{banner}</p>
      </div>

      <section className="card space-y-2">
        <h2 className="font-semibold">{t.yourOrder}</h2>
        {order.order_lines.map((l) => (
          <div key={l.id} className="flex justify-between">
            <span>{l.qty} × {l.menu_items?.name}</span>
            <span>{tzs(l.qty * l.unit_price)}</span>
          </div>
        ))}
        <div className="flex justify-between border-t border-stone-300/50 pt-2 text-lg font-bold">
          <span>{t.total}</span>
          <span>{tzs(order.total)}</span>
        </div>
        <div className="text-sm text-stone-600">
          {order.delivery_type === "home" ? `🏠 ${t.homeOption}` : `📍 ${order.offices?.name ?? ""}`}
          {order.delivery_note ? ` · ${order.delivery_note}` : ""}
        </div>
      </section>

      {order.payment_status === "paid" && (
        <p className="card font-semibold text-green-700">{t.paid}</p>
      )}

      {showPay && (
        <section className="card space-y-3">
          <h2 className="font-semibold">{t.payNow}</h2>
          {payByPhone && (
            <PayByPhone
              orderId={order.id}
              lang={lang}
              t={t}
              total={order.total}
              defaultPhone={displayPhone(order.customers?.phone ?? "")}
              defaultNetwork={detectNetwork(order.customers?.phone ?? "")}
              waitingAgeMs={waitingAgeMs}
              lastStatus={lastStatus}
            />
          )}
          {cycle?.lipa_namba ? (
            <>
              {payByPhone && <div className="border-t border-stone-300/50 pt-3 text-sm font-medium">{t.payOr}</div>}
              <p className="text-sm text-stone-600">{t.payLipaHow}</p>
              <div className="space-y-2 rounded-2xl bg-linear-to-br from-orange-100/90 to-amber-100/80 p-4 text-center shadow-inner">
                <div className="text-sm text-stone-600">{t.lipaNumber}</div>
                <div className="text-3xl font-extrabold tracking-widest">{cycle.lipa_namba}</div>
                <div className="flex justify-center">
                  <CopyValue text={cycle.lipa_namba.replace(/\D/g, "")} label={t.lipaCopy} doneLabel={t.lipaCopied} />
                </div>
                {cycle.lipa_name && (
                  <div className="rounded-xl bg-(--glass) px-3 py-2">
                    <div className="text-xs text-stone-600">{t.lipaAccount}</div>
                    <div className="font-bold tracking-wide">{cycle.lipa_name}</div>
                    <div className="text-xs text-stone-600">{t.lipaAccountHint}</div>
                  </div>
                )}
                <div className="text-sm text-stone-600">{t.amount}: <b>{tzs(order.total)}</b></div>
              </div>
              <p className="text-xs text-stone-600">{t.lipaNetworks}</p>
              {showQr && <QrToggle src="/lipa-qr.png" show={t.lipaShowQr} hide={t.lipaHideQr} hint={t.lipaQrHint} />}
              {order.payment_status === "reported" ? (
                <p className="text-sm text-green-700">{t.payRefSaved} ({order.payment_ref})</p>
              ) : (
                <ToastForm action={reportPayment} success={t.payRefSaved} errorText={t.errToast} className="flex items-start gap-2">
                  {hidden}
                  <textarea name="ref" rows={3} className="input" placeholder={t.payRefLabel} aria-label={t.payRefLabel} maxLength={800} required />
                  <SubmitButton className="btn">{t.payRefSave}</SubmitButton>
                </ToastForm>
              )}
            </>
          ) : (
            !payByPhone && <p className="text-sm text-stone-600">{t.payLater}</p>
          )}
        </section>
      )}
      {order.payment_method === "cash" && order.payment_status !== "paid" && order.status === "confirmed" && (
        <p className="card text-sm text-stone-700">{t.payLater}</p>
      )}

      {standOk && (
        <section className="card space-y-2">
          <h2 className="font-semibold">🔁 {t.standingTitle}</h2>
          {standing?.active ? (
            <p className="text-sm text-stone-600">{t.standingOn}</p>
          ) : standing ? (
            <p className="text-sm text-stone-600">{t.standingPaused}</p>
          ) : (
            <p className="text-sm text-stone-600">{t.standingOffer}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <ToastForm action={makeStandingOrder} success={t.standingSaved} errorText={t.errToast}>
              {hidden}
              <SubmitButton className="btn btn-sm">{standing ? t.standingUpdate : t.standingBtn}</SubmitButton>
            </ToastForm>
            {standing && <Link href={`/s/${standing.token}?lang=${lang}`} className="btn-ghost btn-sm">{t.standingManage}</Link>}
          </div>
        </section>
      )}
      {order.delivery_type === "home" && (order.status === "confirmed" || order.status === "delivered") && (
        <p className="card text-xs text-stone-500">{t.standingHome}</p>
      )}

      <section className="flex flex-wrap gap-2">
        <a
          className="btn-ghost"
          target="_blank"
          href={`https://wa.me/?text=${encodeURIComponent(fill(t.shareMsg, { url: site || "" }))}`}
        >
          {t.share}
        </a>
        {wa && (
          <a className="btn-ghost" target="_blank" href={`https://wa.me/${wa}`}>
            {t.contact}
          </a>
        )}
        <Link className="btn-ghost" href={`/?lang=${lang}`}>{t.another}</Link>
      </section>

      {editable && editData && (
        <EditOrder
          action={editOrderCustomer}
          orderId={order.id}
          version={order.version}
          lang={lang}
          items={editData.items}
          initialQty={editData.initialQty}
          offices={order.delivery_type === "home" ? null : editData.offices}
          officeId={order.offices?.id ?? null}
          note={order.delivery_note}
          notes={order.notes}
          noteRequired={order.delivery_type === "home"}
          labels={{
            open: t.editOrder, save: t.editSave, saved: t.editSaved, close: t.editClose, total: t.editNewTotal,
            office: t.editOffice, note: t.editNote, notes: t.editNotes, error: t.errToast,
          }}
        />
      )}
      {!editable && callToEdit && wa && (
        <p className="text-sm text-stone-600">
          {t.editCallUs}{" "}
          <a className="font-semibold text-orange-700 underline" href={`tel:+${wa.replace(/\D/g, "")}`}>{t.editCallBtn}</a>
        </p>
      )}

      {canCancel && (
        <ToastForm action={cancelOrder} success={t.cancelled} errorText={t.errToast}>
          {hidden}
          <SubmitButton className="btn-red">{t.cancelOrder}</SubmitButton>
        </ToastForm>
      )}
      <ChannelLink title={t.channelTitle} body={t.channelBody} cta={t.channelCta} />
      <StaffLink label={t.staffLink} />
    </main>
  );
}

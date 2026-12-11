"use client";

import { useRef, useState } from "react";
import SubmitButton from "./SubmitButton";
import ToastForm from "./ToastForm";
import type { ActionResult } from "@/lib/result";
import { tzs } from "@/lib/time";

export type EditLabels = {
  open: string;
  save: string;
  saved: string;
  close: string;
  total: string;
  office: string;
  note: string;
  notes: string;
  error: string;
};

/**
 * Change an order: portions per item, the office, the delivery note and other requests. Used by the customer
 * (before the cutoff) and by the cook. The server re-checks every rule; this form only collects the new values.
 * `version` lets the database refuse a change made from an out-of-date page.
 */
export default function EditOrder({
  action,
  orderId,
  version,
  lang,
  items,
  initialQty,
  offices,
  officeId,
  note,
  notes,
  noteRequired,
  labels,
  warning,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  orderId: string;
  version: number;
  lang: string;
  items: { id: string; name: string; price: number }[];
  initialQty: Record<string, number>;
  /** null for home deliveries (they keep their place; only the landmark note can change) */
  offices: { id: string; name: string }[] | null;
  officeId: string | null;
  note: string | null;
  notes: string | null;
  noteRequired?: boolean;
  labels: EditLabels;
  warning?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [qty, setQty] = useState<Record<string, number>>(initialQty);
  const total = items.reduce((s, it) => s + (qty[it.id] ?? 0) * it.price, 0);
  const set = (id: string, n: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(20, n)) }));

  return (
    <details ref={ref} className="rounded-xl bg-(--glass) p-3">
      <summary className="cursor-pointer font-semibold">{labels.open}</summary>
      <ToastForm
        action={action}
        success={labels.saved}
        errorText={labels.error}
        className="mt-3 space-y-3"
        onDone={() => {
          if (ref.current) ref.current.open = false;
        }}
      >
        <input type="hidden" name="order_id" value={orderId} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="lang" value={lang} />
        {warning && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-800">{warning}</p>}

        <div className="space-y-2">
          {items.map((it) => (
            <div key={it.id} className="flex items-center justify-between gap-2">
              <div>
                <div className="font-medium">{it.name}</div>
                <div className="text-xs text-stone-500">{tzs(it.price)}</div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" className="step-btn" aria-label="−" onClick={() => set(it.id, (qty[it.id] ?? 0) - 1)}>−</button>
                <span className="qty-num">{qty[it.id] ?? 0}</span>
                <button type="button" className="step-btn" aria-label="+" onClick={() => set(it.id, (qty[it.id] ?? 0) + 1)}>+</button>
                <input type="hidden" name={`qty_${it.id}`} value={qty[it.id] ?? 0} />
              </div>
            </div>
          ))}
        </div>

        {offices && (
          <label className="block text-sm">
            {labels.office}
            <select name="office_id" defaultValue={officeId ?? ""} className="mt-1 w-full">
              {offices.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-sm">
          {labels.note}
          <input name="delivery_note" defaultValue={note ?? ""} required={noteRequired} minLength={noteRequired ? 3 : undefined} maxLength={160} className="mt-1 w-full" />
        </label>
        <label className="block text-sm">
          {labels.notes}
          <input name="notes" defaultValue={notes ?? ""} maxLength={300} className="mt-1 w-full" />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold">
            {labels.total}: {tzs(total)}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={() => { if (ref.current) ref.current.open = false; }}>
              {labels.close}
            </button>
            <SubmitButton className="btn" >{labels.save}</SubmitButton>
          </div>
        </div>
      </ToastForm>
    </details>
  );
}

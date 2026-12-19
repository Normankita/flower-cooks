"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { sendPayRemindersNow } from "@/app/admin/actions";
import { smsSegments } from "@/lib/reminders";
import { tzs } from "@/lib/time";
import { useToast } from "./Toaster";

type Row = { customerId: string; name: string; phone: string; total: number; text: string; sent: boolean };

/**
 * Polite payment reminder, sent only to the people the cook ticks. Everyone unpaid starts ticked; untick anyone who
 * has already paid (she may not have confirmed it yet). Customers who already got one this cycle are shown as sent.
 */
export default function PayReminder({ cycleId, rows, smsReady }: { cycleId: string; rows: Row[]; smsReady: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [off, setOff] = useState<Set<string>>(new Set());
  const [showText, setShowText] = useState(false);

  const todo = rows.filter((r) => !r.sent);
  const picked = todo.filter((r) => !off.has(r.customerId));
  const segments = picked.reduce((s, r) => s + smsSegments(r.text).segments, 0);
  const toggle = (id: string) =>
    setOff((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const send = () => {
    if (!window.confirm(`Tuma ukumbusho kwa watu ${picked.length} (takriban SMS ${segments})?`)) return;
    start(async () => {
      const r = await sendPayRemindersNow(cycleId, picked.map((p) => p.customerId));
      if (!r.ok) toast(r.reason ?? "Imeshindikana.", "error");
      else if (r.failed > 0) toast(`Zimetumwa ${r.sent}, zimeshindwa ${r.failed}. Bonyeza tena kujaribu zilizoshindwa.`, "error");
      else toast(`Ukumbusho umetumwa kwa ${r.sent} ✓`, "success");
      router.refresh();
    });
  };

  if (rows.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-stone-500">Hakuna wa kukumbushwa bado: wanaoonekana hapa ni wenye oda isiyolipwa (Lipa au taslimu) ambayo muda wake wa kuletwa umepita (au imewekwa “Imeletwa”).</p>
        <button type="button" className="btn btn-sm" disabled>📩 Tuma ukumbusho (0)</button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.customerId} className="flex items-center justify-between gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" disabled={r.sent} checked={!r.sent && !off.has(r.customerId)} onChange={() => toggle(r.customerId)} />
              <span>{r.name}</span>
            </label>
            <span className="text-stone-600">
              {tzs(r.total)} {r.sent && <span className="badge bg-green-100 text-green-800">Imetumwa ✓</span>}
            </span>
          </li>
        ))}
      </ul>
      {picked[0] && (
        <div>
          <button type="button" className="text-xs text-orange-800 underline" onClick={() => setShowText((s) => !s)}>
            {showText ? "Ficha ujumbe" : "Angalia ujumbe"}
          </button>
          {showText && <pre className="mt-1 whitespace-pre-wrap rounded-xl bg-stone-50 p-2 font-sans text-xs text-stone-700">{picked[0].text}</pre>}
        </div>
      )}
      <button type="button" className="btn btn-sm" onClick={send} disabled={pending || picked.length === 0 || !smsReady}>
        {pending ? "Inatuma…" : `📩 Tuma ukumbusho (${picked.length})`}
      </button>
      {!smsReady && <p className="text-xs text-red-700">SMS haijawekwa bado.</p>}
    </div>
  );
}

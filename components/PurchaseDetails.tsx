import { useEffect, useRef, useState } from "react";
import { dateTime, formatDate, rupees } from "@/lib/format";
import { stockChanges, type Purchase } from "@/lib/inventory/purchaseEdit";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";
import { PurchaseChanges } from "./PurchaseChanges";
import { PurchaseEditor } from "./PurchaseEditor";

type Revision = { revision: number; action: "edit" | "cancel"; changed_at: string; changed_by_name: string | null; previous_bill: Purchase };

function BillLines({ bill }: { bill: Purchase }) {
  return (
    <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100 text-sm">
      {bill.purchase_items.map(l => (
        <li key={l.id} className="flex justify-between gap-3 py-2">
          <span className="min-w-0 break-words">
            {l.description}
            <span className="block text-xs text-slate-500">
              {[l.part_number, l.mrp != null && `MRP ${rupees(l.mrp)}`,
                l.discount_pct != null && `${l.discount_pct}% discount`].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span className="shrink-0 text-right">{l.qty} × {l.rate != null ? rupees(l.rate) : "—"}</span>
        </li>
      ))}
      {bill.bill_total != null && Math.abs(bill.bill_total - bill.total) > 1 && (
        <li className="py-2 text-xs text-slate-600">Buying rates total {rupees(bill.total)}. The bill total can include taxes and rounding.</li>
      )}
    </ul>
  );
}

function useOriginal(bill: Purchase) {
  const [urls, setUrls] = useState<string[] | null>(null);
  useEffect(() => {
    if (!bill.file_paths.length) return;
    let alive = true;
    apiFetch("/api/purchases/original", { method: "POST", body: JSON.stringify({ id: bill.id }) })
      .then(async res => res.ok ? (await res.json()).urls : [])
      .then(result => { if (alive) setUrls(result); })
      .catch(() => { if (alive) setUrls([]); });
    return () => { alive = false; };
  }, [bill]);
  return urls;
}

function OriginalLinks({ bill }: { bill: Purchase }) {
  const urls = useOriginal(bill);
  if (!bill.file_paths.length) return null;
  if (!urls?.length) return <p className="text-sm text-slate-500">{urls ? "Original bill unavailable." : "Loading original…"}</p>;
  return (
    <div className="flex flex-wrap gap-3 text-sm font-medium text-emerald-800">
      {urls.map((url, i) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="underline">
        {urls.length > 1 ? `Original · page ${i + 1}` : "Open original bill"}
      </a>)}
    </div>
  );
}

export function EditPurchase({ bill, onSaved, onDiscard }: {
  bill: Purchase; onSaved: () => void; onDiscard: () => void;
}) {
  const urls = useOriginal(bill);
  return (
    <div>
      <h1 className="page-title">Edit supplier bill</h1>
      <p className="px-4 pb-3 text-sm text-slate-600">
        Uncheck a line to remove it. Select <b>Change part</b> to transfer stock.
      </p>
      {bill.file_paths.length > 0 && !urls?.length &&
        <p className="px-4 pb-3 text-sm text-amber-800">{urls ? "Original bill unavailable. You can still edit saved details." : "Loading original…"}</p>}
      <PurchaseEditor existing={bill} scan={null} previews={urls ?? []} pdf={bill.file_paths[0]?.endsWith(".pdf") ?? false}
        onCancel={onDiscard} onSaved={onSaved} />
    </div>
  );
}

export function PurchaseDetails({ bill, onEdit, onCancelled }: {
  bill: Purchase; onEdit: () => void; onCancelled: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<Revision[] | null>(null);
  useEffect(() => {
    if (!bill.revision) return;
    let alive = true;
    supabaseBrowser().from("purchase_revisions").select("revision, action, changed_at, changed_by_name, previous_bill")
      .eq("purchase_id", bill.id).order("revision", { ascending: false })
      .then(({ data }) => { if (alive) setHistory((data ?? []) as Revision[]); });
    return () => { alive = false; };
  }, [bill.id, bill.revision]);

  async function cancelBill() {
    if (busy) return;
    setBusy(true);
    const result = await supabaseBrowser().rpc("revise_purchase", {
      p_id: bill.id, p_revision: bill.revision, p_cancel: true, payload: { original_line_count: bill.purchase_items.length },
    });
    setBusy(false);
    if (result.error) return setError(result.error.message);
    dialog.current?.close();
    onCancelled();
  }

  return (
    <div className="space-y-3">
      <p className="pt-2 text-xs text-slate-500">{bill.source === "scan" ? "Scanned" : "Typed"} · {dateTime(bill.created_at)}</p>
      <BillLines bill={bill} />
      <OriginalLinks bill={bill} />
      {bill.revision > 0 && (
        <details className="rounded-lg bg-slate-50 p-3 text-sm">
          <summary className="cursor-pointer font-medium">Change history ({bill.revision})</summary>
          {!history?.length && <p>{history ? "History unavailable." : "Loading…"}</p>}
          {history?.map(({ revision, action, changed_at, changed_by_name, previous_bill: old }) => (
            <details key={revision} className="mt-2 border-t border-slate-200 pt-2">
              <summary className="cursor-pointer">{action === "edit" ? "Edited" : "Cancelled"}{changed_by_name && ` by ${changed_by_name}`} · {dateTime(changed_at)}</summary>
              <p className="mt-2 font-medium">Before {action === "edit" ? "edit" : "cancellation"}</p>
              <p>{[old.supplier_name, old.invoice_no && `#${old.invoice_no}`, formatDate(old.invoice_date), rupees(old.bill_total ?? old.total)].filter(Boolean).join(" · ")}</p>
              <BillLines bill={old} />
            </details>
          ))}
        </details>
      )}
      {!bill.cancelled_at && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
          <button className="btn-secondary !min-h-10" onClick={onEdit}>Edit bill</button>
          <button className="min-h-10 px-2 text-sm font-semibold text-red-700"
            onClick={() => { setError(""); dialog.current?.showModal(); }}>Cancel bill</button>
          <dialog ref={dialog} aria-labelledby="cancel-title" onCancel={e => { if (busy) e.preventDefault(); }}
            className="m-auto w-[calc(100%-2rem)] max-w-sm space-y-3 rounded-2xl p-5 text-slate-900 backdrop:bg-black/40">
            <h2 className="text-lg font-semibold" id="cancel-title">Cancel supplier bill?</h2>
            <p className="break-words text-sm">{bill.supplier_name} {bill.invoice_no && `· #${bill.invoice_no}`} · {rupees(bill.bill_total ?? bill.total)}</p>
            <PurchaseChanges changes={stockChanges(bill, [])} />
            <p className="text-sm">This reverses stock permanently. Prices and bill history stay unchanged.</p>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary flex-1" disabled={busy} onClick={() => dialog.current?.close()}>Keep bill</button>
              <button className="btn-danger" disabled={busy} onClick={cancelBill}>{busy ? "Cancelling…" : "Cancel bill"}</button>
            </div>
          </dialog>
        </div>
      )}
    </div>
  );
}

"use client";
import { validAmount } from "@/lib/validation";
import { PurchaseTable, type DraftLine } from "./PurchaseTable";
import { PurchaseChanges } from "./PurchaseChanges";
import { correctedRow, savedLines, stockChanges, type Purchase } from "@/lib/inventory/purchaseEdit";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { formatDate, isoDate, rupees } from "@/lib/format";
import { DateField } from "./DateField";
import { purchaseRow, purchaseSummary, type PurchaseLine } from "@/lib/matching/purchase";
import Image from "next/image";
import { ItemSearch, toItemInfo, type ItemInfo } from "./ItemSearch";

export type ScanResult = {
  page_counts?: number[];
  supplier_name: string; invoice_no: string; invoice_date: string; bill_total: number | null;
  lines: PurchaseLine[]; duplicate: boolean; model_used: string; file_paths: string[];
};

/** Review a draft or correct a saved bill without posting the original stock again. */
export function PurchaseEditor({ scan, existing, previews, pdf, onSaved, onCancel }: {
  existing?: Purchase;
  previews: string[];
  pdf: boolean;
  scan: ScanResult | null;
  onSaved: (summary: { id: number; items: number; units: number; total: number }) => void;
  onCancel: () => void;
}) {
  const initial = existing ?? scan;
  const [supplier, setSupplier] = useState(initial?.supplier_name ?? "");
  const [invoiceNo, setInvoiceNo] = useState(initial?.invoice_no ?? "");
  const [invoiceDate, setInvoiceDate] = useState(() => formatDate(initial ? initial.invoice_date : new Date()));
  const [billTotal, setBillTotal] = useState(String(initial?.bill_total ?? ""));
  const [initialLines] = useState(() => existing ? savedLines(existing) : scan?.lines ?? []);
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines.map(l => ({ ...l, edited: false })));
  const [items, setItems] = useState<Map<number, ItemInfo>>(new Map());
  const [updateCost, setUpdateCost] = useState(existing?.updated_cost ?? true);
  const [picker, setPicker] = useState<{ lineKey: string | null } | null>(null);
  const [showOriginal, setShowOriginal] = useState(true);
  const [page, setPage] = useState(0);
  const [summaryConfirmed, setSummaryConfirmed] = useState(false);
  const [differenceConfirmed, setDifferenceConfirmed] = useState(false);
  const summaryPage = scan?.page_counts?.includes(0) ? scan.page_counts.length : null;
  const [zoom, setZoom] = useState(1);
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState(false);

  // Item labels for the scanned lines + supplier names for autocomplete (once).
  useEffect(() => {
    const ids = Array.from(new Set(initialLines.flatMap((l) => [...(l.item_id ? [l.item_id] : []), ...l.alternatives])));
    if (ids.length) {
      supabaseBrowser().from("items")
        .select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty").in("id", ids)
        .then(({ data }) => setItems((prev) => {
          const next = new Map(prev);
          (data ?? []).forEach((r) => next.set(Number(r.id), toItemInfo(r as ItemInfo)));
          return next;
        }));
    }
    supabaseBrowser().rpc("accounts", { p_kind: "supplier", p_action: "list" })
      .then(({ data }) => setSuppliers((data ?? []).filter((s: { archived: boolean }) => !s.archived)
        .map((s: { name: string }) => s.name)));
  }, [initialLines]);

  function update(key: string, patch: Partial<DraftLine>) {
    setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch, edited: true } : l));
    setErr(null);
  }

  const saving = lines.filter(l => l.checked);
  const { quantities, units, total: linesTotal } = purchaseSummary(lines);
  const changes = existing && stockChanges(existing, lines);
  const deltas = changes ? new Map([...changes].map(([key, change]) => [key, change.delta])) : quantities;
  const hasOriginal = previews.length > 0;
  const skipped = lines.length - saving.length;
  const billTotalNum = Number(billTotal) || 0;
  const mismatch = billTotal !== "" && Math.abs(billTotalNum - linesTotal) > 0.005;

  function pick(item: ItemInfo) {
    setItems((prev) => new Map(prev).set(item.id, item));
    const target = picker?.lineKey;
    if (existing) {
      const part = { item_id: item.id, description: item.description, part_number: item.part_number ?? "",
        brand: item.brand, checked: true, match: "manual" as const };
      if (target) update(target, part);
      else setLines(ls => [...ls, {
        ...part, key: crypto.randomUUID(), qty: 1, rate: null, mrp: item.mrp, discount_pct: null, confidence: "high",
        alternatives: [], supplier_code: "", code_key: "", line_text: "", edited: true,
      }]);
    } else if (target) update(target, { item_id: item.id, checked: true });
    else {
      const existing = lines.find((l) => l.item_id === item.id && l.match === "manual");
      if (existing) update(existing.key, { qtyText: undefined, qty: existing.qty + 1, checked: true });
      else setLines((ls) => [...ls, {
        key: `m${Date.now()}`, item_id: item.id, qty: 1, rate: null, checked: true, confidence: "high", match: "manual",
        part_number: "", description: "", brand: "", mrp: null, discount_pct: null,
        alternatives: [], supplier_code: "", code_key: "", line_text: "", edited: false,
      }]);
    }
    setPicker(null);
  }

  async function review() {
    setErr(null);
    if (summaryPage && !summaryConfirmed) return setErr(`Check that page ${summaryPage} contains only totals before continuing.`);
    if (!supplier.trim()) return setErr("Enter the supplier name.");
    if (invoiceDate && !isoDate(invoiceDate)) return setErr("Enter a valid date in DD/MM/YYYY format.");
    if (saving.length === 0) return setErr("Tick at least one item.");
    if (existing && saving.some(l => !l.description.trim())) return setErr("Enter a part name for every selected line.");
    const missing = saving.find(l => !l.item_id && !l.history_id
      && (l.match !== "none" || !l.description.trim() || l.mrp === null));
    if (missing) return setErr(`Line ${lines.indexOf(missing) + 1} needs a catalog match or a new part name and MRP.`);
    if (billTotal && !validAmount(billTotal)) return setErr("Enter a non-negative invoice total with up to two decimal places.");
    if (saving.some(l => (l.mrp !== null && !validAmount(l.mrpText ?? String(l.mrp), false, 8)) ||
      (l.discount_pct !== null && (!validAmount(l.discountText ?? String(l.discount_pct)) || l.discount_pct > 100)))) {
      return setErr("Check the MRP and discount (0–100%). Use up to two decimal places.");
    }
    if (saving.some(l => l.rate !== null && !validAmount(l.rateText ?? String(l.rate), false, 8))) {
      return setErr("Enter non-negative rates with up to two decimal places.");
    }
    const bad = saving.find(l => !/^\d+$/.test(l.qtyText ?? String(l.qty)) || l.qty <= 0 || l.qty > 2_147_483_647);
    if (bad) return setErr("Every quantity must be a whole number above 0.");
    if (invoiceNo.trim()) {
      setBusy(true);
      try {
        const { data, error } = await supabaseBrowser().rpc("shop_tools", { task:"duplicate",
          args:{ supplier:supplier.trim(), number:invoiceNo.trim(), id:existing?.id } });
        if (error) throw error;
        if (data) return setErr("Already saved as supplier bill #"+data.id+" ("+data.number+"). Open Supplier Bills to correct it.");
      } catch {
        return setErr("Could not check for duplicate bills. Check the connection and retry.");
      } finally { setBusy(false); }
    }
    setDuplicate(false);
    setDifferenceConfirmed(false);
    confirmDialog.current?.showModal();
  }

  async function save() {
    if (busy || (mismatch && !differenceConfirmed)) return;
    setBusy(true);
    const payload = {
      supplier_name: supplier.trim(),
      invoice_no: invoiceNo.trim(),
      invoice_date: isoDate(invoiceDate),
      bill_total: billTotal,
      ...(existing ? { original_line_count: initialLines.length } : {
        source: scan ? "scan" : "manual",
        file_paths: scan?.file_paths ?? [],
        model_used: scan?.model_used ?? null,
      }),
      update_cost: updateCost,
      lines: saving.map(l => existing ? correctedRow(l, existing) :
        purchaseRow(l, l.match === "manual" ? "manual" : l.edited ? "ai_edited" : "ai_correct")),
    };
    try {
      const db = supabaseBrowser();
      const { data, error, status } = existing
        ? await db.rpc("revise_purchase", { p_id: existing.id, p_revision: existing.revision, payload })
        : await db.rpc("record_purchase", { ...(scan && { import_catalog: true }), payload });
      if (status === 0) throw new Error();
      if (error) {
        if (error.message.includes("DUPLICATE")) return setDuplicate(true);
        confirmDialog.current?.close();
        return setErr(error.message);
      }
      onSaved({ id: Number(data), items: saving.length, units, total: linesTotal });
    } catch {
      confirmDialog.current?.close();
      setErr("Could not confirm the save. Check Supplier Bills before retrying.");
    } finally { setBusy(false); }
  }

  return (
    <div className="pb-48">
      <div className="card mx-4 grid gap-2 md:grid-cols-[2fr_minmax(290px,2fr)_1fr]">
        {scan?.duplicate && (
          <p className="col-span-full rounded-lg bg-red-50 p-2 text-sm text-red-800">⚠ A bill with this number from this supplier was already added. Check before saving.</p>
        )}
        <label className="block text-sm">Supplier *
          <input className="input mt-1" list="supplier-names" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Distributor name" />
          <datalist id="supplier-names">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <div className="grid grid-cols-[1fr_minmax(132px,1fr)] gap-2">
          <label className="block text-sm">Bill no.
            <input className="input mt-1" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </label>
          <div className="text-sm">
            <span className="mb-1 block">Date</span>
            <DateField value={invoiceDate} onChange={setInvoiceDate} />
          </div>
        </div>
        <label className="block text-sm">Bill total ₹
          <input className="input mt-1" inputMode="decimal" value={billTotal} onChange={(e) => setBillTotal(e.target.value)} />
        </label>
      </div>

      {scan?.page_counts && <div className="mx-4 mt-3 space-y-2 text-sm">
        <p className="font-semibold">Rows read from each photo</p>
        <div className="flex flex-wrap gap-2">
          {scan.page_counts.map((count, i) => <button type="button" key={i}
            className="btn-secondary min-h-10 px-3 text-sm" aria-pressed={showOriginal && page === i}
            onClick={() => { setPage(i); setZoom(1); setShowOriginal(true); }}>
            Page {i + 1} · {count} {count === 1 ? "row" : "rows"}
          </button>)}
        </div>
        {summaryPage && <label className="flex gap-2 rounded-lg bg-amber-50 p-3 text-amber-900">
          <input type="checkbox" checked={summaryConfirmed} onChange={e => setSummaryConfirmed(e.target.checked)} />
          I checked page {summaryPage}. It contains totals only, with no items to add.
        </label>}
      </div>}
      <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Bill items <span className="text-sm font-normal text-slate-500">{saving.length} of {lines.length} selected</span></h2>
        {hasOriginal && <button className="min-h-10 text-sm font-semibold text-emerald-800" aria-expanded={showOriginal}
          onClick={() => setShowOriginal(!showOriginal)}>{showOriginal ? "Hide original" : "Show original"}</button>}
      </div>
      <div className={`mx-4 mt-2 grid items-start gap-3 ${hasOriginal && showOriginal ? "xl:grid-cols-[minmax(682px,2fr)_minmax(0,1fr)]" : ""}`}>
        <div className="min-w-0">
          <PurchaseTable lines={lines} items={items} quantities={deltas} editing={!!existing} update={update}
            choose={lineKey => setPicker({ lineKey })} remove={key => setLines(ls => ls.filter(l => l.key !== key))} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn-secondary flex-1" onClick={() => setPicker({ lineKey: null })}>＋ Add item</button>
            {initial && <button className="btn-secondary flex-1" onClick={() => setLines(ls => [...ls, {
              key: crypto.randomUUID(), item_id: null, qty: 1, rate: null, checked: true, confidence: "high", match: "none",
              part_number: "", description: "", brand: "", mrp: null, discount_pct: null, alternatives: [],
              supplier_code: "", code_key: "", line_text: "", edited: true,
            }])}>＋ New part</button>}
          </div>
        </div>
        {hasOriginal && showOriginal && (
          <aside className="card row-start-1 min-w-0 p-2 xl:sticky xl:top-16 xl:col-start-2">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 text-sm font-semibold">
              Original bill
              <a href={previews[page]} target="_blank" rel="noopener noreferrer"
                className="text-xs text-emerald-800 underline">Open full size</a>
            </div>
            {!pdf && <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              {previews.length > 1 && <select aria-label="Bill photo" className="min-h-10 rounded-lg border border-slate-300 px-2"
                value={page} onChange={e => { setPage(Number(e.target.value)); setZoom(1); }}>
                {previews.map((url, i) => <option key={url} value={i}>Page {i+1} of {previews.length}</option>)}
              </select>}
              <div className="flex items-center rounded-lg border border-slate-300">
                <button className="size-10 text-lg disabled:opacity-30" disabled={zoom <= 1} aria-label="Zoom out" onClick={() => setZoom(zoom - 0.5)}>−</button>
                <span className="w-12 text-center tabular-nums">{zoom * 100}%</span>
                <button className="size-10 text-lg disabled:opacity-30" disabled={zoom >= 3} aria-label="Zoom in" onClick={() => setZoom(zoom + 0.5)}>+</button>
              </div>
            </div>}
            <div key={page} className="max-h-[35dvh] overflow-auto bg-slate-100 xl:max-h-[calc(100dvh-19rem)]">
              {pdf ? <iframe title="Original supplier PDF" src={`${previews[0]}#toolbar=0&view=FitH`}
                className="h-[35dvh] w-full xl:h-[calc(100dvh-16rem)]" /> :
                <Image src={previews[page]} alt={`Bill page ${page+1}`} width={1000} height={1400}
                  unoptimized className="h-auto max-w-none" style={{ width: `${zoom * 100}%` }} />}
            </div>
          </aside>
        )}
      </div>

      {picker && (
        <div className="fixed inset-0 z-30 flex flex-col bg-white">
          <div className="flex items-center justify-between border-b p-4">
            <h2 className="font-semibold">{picker.lineKey ? "Choose the correct part" : "Add item"}</h2>
            <button className="btn-secondary !min-h-10" onClick={() => setPicker(null)}>Close</button>
          </div>
          <div className="flex-1 overflow-y-auto p-4"><ItemSearch autoFocus onPick={pick} /></div>
        </div>
      )}

      <dialog ref={confirmDialog} aria-labelledby="confirm-title" onCancel={e => { if (busy) e.preventDefault(); }}
        className="m-auto w-[calc(100%-2rem)] max-w-sm space-y-3 rounded-2xl p-5 text-slate-900 backdrop:bg-black/40">
        <h2 id="confirm-title" className="text-lg font-semibold">{duplicate ? "Bill already added" : "Confirm stock changes"}</h2>
        <p className="break-words text-sm">{supplier} {invoiceNo && `· #${invoiceNo}`}</p>
        <p className="font-semibold">{saving.length} {saving.length === 1 ? "line" : "lines"} · {units} pcs · {rupees(linesTotal)}</p>
        {skipped > 0 && <p className="text-sm text-amber-800">{skipped} unselected {skipped === 1 ? "line" : "lines"} will be {existing ? "excluded from this bill" : "skipped"}.</p>}
        {changes && <PurchaseChanges changes={changes} items={items} />}
        {existing && <p className="text-sm text-slate-600">Newer prices are protected. Name and number edits only affect this bill.</p>}
        {mismatch && !duplicate && <label className="block text-sm text-amber-800">
          <input type="checkbox" checked={differenceConfirmed} onChange={e => setDifferenceConfirmed(e.target.checked)} />{" "}
          I checked all pages and charges. The bill total of {rupees(billTotalNum)} differs from the selected items by {rupees(Math.abs(billTotalNum - linesTotal))}.
        </label>}
        {initial && saving.some(l => !l.item_id) && <p className="text-sm">Missing parts will be created in the catalog.</p>}
        {scan && quantities.size < saving.length && <p className="text-sm">The last selected line for each repeated part sets its current prices.</p>}
        {duplicate && <p role="alert" className="text-sm text-red-800">Already saved. Open Supplier Bills to edit the original or check the invoice number.</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary flex-1" disabled={busy} onClick={() => confirmDialog.current?.close()}>Back</button>
          {!duplicate && <button className="btn-primary" disabled={busy || (mismatch && !differenceConfirmed)} onClick={save}>
            {busy ? "Saving…" : existing ? "Save changes" : "Confirm & add stock"}
          </button>}
        </div>
      </dialog>

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 lg:left-(--sidebar-width) z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <div className="mx-auto max-w-6xl space-y-2">
          {mismatch && (
            <p className="text-xs text-amber-800">⚠ Items {rupees(linesTotal)} ≠ bill {rupees(billTotalNum)}. Check tax and discounts.</p>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} />
            Update buying prices from this bill
          </label>
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <div className="flex items-center gap-2">
            <div className="flex-1 text-sm">
              <b>{saving.length}/{lines.length}</b> lines · <b>{units}</b> pcs
              <span className="block text-xs text-slate-500">{rupees(linesTotal)}</span>
            </div>
            <button className="btn-secondary !min-h-11 max-sm:px-3" onClick={onCancel} disabled={busy}>{existing ? "Discard" : "Cancel"}</button>
            <button className="btn-primary !min-h-11 max-sm:px-3" onClick={review} disabled={busy || saving.length === 0}>
              {existing ? "Review changes" : "Review total"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

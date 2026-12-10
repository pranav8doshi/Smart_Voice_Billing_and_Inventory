"use client";
import Link from "next/link";
import { useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";
import {
  addTemplateRows, parseSheet, planStockAdd, planStockFileUpdate, plansToOps, stockFileRows,
  type ItemRecord, type Plan, type RowError,
} from "@/lib/inventory/excel";

type Mode = "update" | "add";
type Preview = { mode: Mode; fileName: string; plans: Plan[]; errors: RowError[] };

async function loadAllItems(): Promise<ItemRecord[]> {
  const { data, error } = await supabaseBrowser().rpc("owner_items");
  if (error) throw new Error(error.message);
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id), brand: String(r.brand), part_number: (r.part_number as string) ?? null,
    vehicle_models: (r.vehicle_models as string[]) ?? [], description: String(r.description),
    category: (r.category as string) ?? null, qty: Number(r.qty), min_qty: Number(r.min_qty),
    customer_price: Number(r.customer_price), mrp: num(r.mrp), cost_price: num(r.cost_price),
    discount_pct: num(r.discount_pct), mechanic_price: num(r.mechanic_price),
    rack_location: (r.rack_location as string) ?? null, keywords: (r.keywords as string) ?? "", active: Boolean(r.active),
  }));
}

async function download(rows: (string | number | null)[][], fileName: string) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  await writeXlsxFile(rows, { sheet: "Stock", stickyRowsCount: 1 }).toFile(fileName);
}

export default function ExcelPage() {
  return (
    <OwnerOnly>
      <ExcelTools />
    </OwnerOnly>
  );
}

function ExcelTools() {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [updatePrices, setUpdatePrices] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);

  async function downloadStock() {
    setErr(null);
    setBusy("Preparing file…");
    try {
      const items = await loadAllItems();
      await download(stockFileRows(items), `stock-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Download failed");
    }
    setBusy(null);
  }

  async function upload(file: File, mode: Mode) {
    setErr(null);
    setDone(null);
    setBusy("Reading file…");
    try {
      if (!/\.xlsx$/i.test(file.name)) throw new Error("Please upload an Excel .xlsx file (in Excel: File → Save As → Excel Workbook).");
      const { readSheet } = await import("read-excel-file/browser");
      const rows = (await readSheet(file)) as unknown[][];
      const { records, errors: parseErrors } = parseSheet(rows);
      const items = await loadAllItems();
      const planned = mode === "update" ? planStockFileUpdate(records, items) : planStockAdd(records, items, { updatePrices });
      setPreview({ mode, fileName: file.name, plans: planned.plans, errors: [...parseErrors, ...planned.errors].sort((a, b) => a.rowNo - b.rowNo) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read the file");
    }
    setBusy(null);
  }

  if (preview) {
    return <PreviewChanges preview={preview} onCancel={() => setPreview(null)}
      onSaved={(msg) => { setPreview(null); setDone(msg); }} />;
  }

  const fileInput = (mode: Mode, label: string) => (
    <label className={`btn-primary w-full cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""}`}>
      {label}
      <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f, mode); }} />
    </label>
  );

  return (
    <div className="space-y-4 px-4 pb-6">
      <div className="flex items-center justify-between pt-5">
        <h1 className="text-xl font-bold">Excel</h1>
        <Link href="/inventory" className="text-sm text-slate-500 underline">Back to stock</Link>
      </div>
      {busy && <p className="rounded-xl bg-slate-100 p-3 text-sm">{busy}</p>}
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{err}</p>}
      {done && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">✅ {done}</p>}

      <section className="card space-y-3">
        <h2 className="font-semibold">1 · Edit your stock in Excel</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>Download the current stock (all items, all columns).</li>
          <li>Change quantities, prices or details in Excel. Add new products as new rows <b>with the ID empty</b>.</li>
          <li>Upload the file. You&apos;ll see every change before anything is saved.</li>
        </ol>
        <p className="text-xs text-slate-500">Keep the ID column. An empty cell means &quot;no change&quot;. Quantity here is the full stock count (not added).</p>
        <button className="btn-secondary w-full" disabled={!!busy} onClick={downloadStock}>⬇️ Download current stock (.xlsx)</button>
        {fileInput("update", "⬆️ Upload edited stock file")}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">2 · Add stock from an Excel sheet</h2>
        <p className="text-sm text-slate-600">
          Each row&apos;s <b>Quantity is added</b> to current stock. Products are matched by ID, then part number, then brand + description.
          Products not found are <b>added as new items</b> (they need Brand, Description and Customer Price).
        </p>
        <button className="btn-secondary w-full" disabled={!!busy} onClick={() => download(addTemplateRows(), "add-stock-template.xlsx")}>
          ⬇️ Download template
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={updatePrices} onChange={(e) => setUpdatePrices(e.target.checked)} />
          Also update prices (Customer / Cost / MRP) from the sheet for existing products
        </label>
        {fileInput("add", "⬆️ Upload stock sheet")}
      </section>
    </div>
  );
}

function fmt(v: unknown): string {
  if (v == null || v === "") return "—";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

function PreviewChanges({ preview, onCancel, onSaved }: { preview: Preview; onCancel: () => void; onSaved: (msg: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { plans, errors, mode } = preview;

  const creates = plans.filter((p) => p.op === "create");
  const adds = plans.filter((p) => p.op === "add");
  const updates = plans.filter((p) => p.op === "update");
  const units = plans.reduce((s, p) => s + (p.op === "add" ? p.addQty : p.op === "create" ? p.qty : 0), 0);

  async function confirm() {
    setBusy(true);
    setErr(null);
    const { data, error } = await supabaseBrowser().rpc("apply_item_changes", {
      p_ops: plansToOps(plans),
      p_note: note.trim() || (mode === "add" ? `excel stock-in: ${preview.fileName}` : `excel stock file: ${preview.fileName}`),
    });
    setBusy(false);
    if (error) return setErr(error.message);
    const r = data as { created: number; updated: number; added: number };
    onSaved(`Saved: ${r.added} item(s) restocked, ${r.updated} updated, ${r.created} new item(s) added.`);
  }

  return (
    <div className="pb-44">
      <h1 className="page-title">Check changes</h1>
      <div className="space-y-3 px-4">
        <div className="card grid grid-cols-3 gap-2 text-center text-sm">
          <div><p className="text-2xl font-bold">{mode === "add" ? adds.length : updates.length}</p>{mode === "add" ? "restocked" : "changed"}</div>
          <div><p className="text-2xl font-bold">{creates.length}</p>new items</div>
          <div><p className={`text-2xl font-bold ${errors.length ? "text-red-600" : ""}`}>{errors.length}</p>rows skipped</div>
        </div>
        {mode === "add" && <p className="text-sm text-slate-600">Total pieces added: <b>{units}</b></p>}
        {plans.length === 0 && <p className="card text-sm">No changes found in <b>{preview.fileName}</b>.</p>}

        {errors.length > 0 && (
          <section className="card border-red-200">
            <h2 className="mb-1 font-semibold text-red-700">Rows that will be skipped</h2>
            <ul className="space-y-1 text-sm">
              {errors.map((e, i) => <li key={i}><b>Row {e.rowNo}:</b> {e.message}</li>)}
            </ul>
            <p className="mt-2 text-xs text-slate-500">Fix these in Excel and upload again, or confirm to save the other rows.</p>
          </section>
        )}

        {adds.length > 0 && (
          <section className="card">
            <h2 className="mb-1 font-semibold">Stock added to existing items</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {adds.map((p) => p.op === "add" && (
                <li key={p.id} className="py-2">
                  <span className="flex justify-between gap-2"><span>{p.label}</span>
                    <span className="shrink-0">{p.fromQty} <b className="text-emerald-700">+{p.addQty}</b> = {p.fromQty + p.addQty}</span></span>
                  {p.changes.map((c) => <span key={c.field} className="block text-xs text-slate-500">{c.label}: {fmt(c.from)} → <b>{fmt(c.to)}</b></span>)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {updates.length > 0 && (
          <section className="card">
            <h2 className="mb-1 font-semibold">Changed items</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {updates.map((p) => p.op === "update" && (
                <li key={p.id} className="py-2">
                  <span className="font-medium">{p.label}</span>
                  {p.qty && <span className="block text-xs">Quantity: {p.qty.from} → <b className="text-emerald-700">{p.qty.to}</b></span>}
                  {p.changes.map((c) => <span key={c.field} className="block text-xs text-slate-600">{c.label}: {fmt(c.from)} → <b>{fmt(c.to)}</b></span>)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {creates.length > 0 && (
          <section className="card">
            <h2 className="mb-1 font-semibold">New items</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {creates.map((p) => p.op === "create" && (
                <li key={p.rowNo} className="flex justify-between gap-2 py-2">
                  <span>{p.label}{p.fields.part_number ? <span className="text-xs text-slate-500"> · {p.fields.part_number}</span> : null}</span>
                  <span className="shrink-0">qty {p.qty} · {rupees(p.fields.customer_price)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-14 z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <div className="mx-auto max-w-xl space-y-2">
          {plans.length > 0 && <input className="input !min-h-10" placeholder="Note (optional, e.g. supplier name)" value={note} onChange={(e) => setNote(e.target.value)} />}
          {err && <p className="text-sm text-red-700">{err}</p>}
          <div className="flex gap-2">
            <button className="btn-secondary flex-1" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className="btn-primary flex-1" onClick={confirm} disabled={busy || plans.length === 0}>
              {busy ? "Saving…" : `Confirm & save ${plans.length}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

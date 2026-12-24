"use client";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { OwnerOnly } from "@/components/Nav";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { formatDate, rupees } from "@/lib/format";
import { EditPurchase, PurchaseDetails } from "@/components/PurchaseDetails";
import type { Purchase } from "@/lib/inventory/purchaseEdit";

/** Owner: history of supplier bills added to stock. */
export default function PurchasesPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<p>Loading…</p>}><Purchases /></Suspense>
    </OwnerOnly>
  );
}

function Purchases() {
  const id = Number(useSearchParams().get("id")) || null;
  const [single, setSingle] = useState(id);
  const [rows, setRows] = useState<Purchase[] | null>(null);
  const [open, setOpen] = useState<number | null>(id);
  const [q, setQ] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);

  const [editing, setEditing] = useState<Purchase | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  function reload(message: string) {
    setEditing(null);
    setRows(null);
    setNotice(message);
    setRefresh(n => n + 1);
  }

  useEffect(() => {
    let alive = true;
    let query = supabaseBrowser()
      .from("purchases")
      .select("id, supplier_name, invoice_no, invoice_date, total, bill_total, source, created_at, revision, cancelled_at, updated_cost, file_paths, purchase_items(id, item_id, description, qty, rate, part_number, mrp, discount_pct, supplier_code, code_key, source)")
      .order("id", { referencedTable: "purchase_items" })
      .order("created_at", { ascending: false })
      .limit(100);
    if (single) query = query.eq("id", single);
    else if (!showCancelled) query = query.is("cancelled_at", null);
    const term = q.trim().replace(/[%_,()]/g, "");
    if (term) query = query.or(`supplier_name.ilike.%${term}%,invoice_no.ilike.%${term}%`);
    query.then(({ data, error }) => {
      if (!alive) return;
      setError(error?.message ?? "");
      setRows((data ?? []) as Purchase[]);
    });
    return () => {
      alive = false;
    };
  }, [q, refresh, showCancelled, single]);

  if (editing) return <EditPurchase bill={editing}
    onDiscard={() => reload("")} onSaved={() => { setQ(""); reload("Changes saved."); }} />;

  return (
    <div className="space-y-3 px-4 pb-6">
      <div className="flex items-center justify-between pt-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Supplier Bills</h1>
        <Link href="/inventory/purchase" className="btn-primary !min-h-10 !px-3 text-sm">＋ New Bill</Link>
      </div>
      <Link href="/suppliers" className="text-sm font-semibold text-emerald-800">Supplier accounts</Link>
      {single ? <button className="ml-4 text-sm font-semibold text-emerald-800" onClick={() => {
        setSingle(null); setOpen(null); window.history.replaceState(null, "", "/inventory/purchases");
      }}>Show all bills</button> : <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <input className="input min-w-48 flex-1" aria-label="Search supplier or bill number" placeholder="Search supplier or bill no."
          value={q} onChange={(e) => { setQ(e.target.value); setNotice(""); }} />
        <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-5 accent-emerald-700" checked={showCancelled}
            onChange={e => { setRows(null); setShowCancelled(e.target.checked); setNotice(""); }} />
          Show cancelled
        </label>
      </div>}
      {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : !rows ? <p className="py-6 text-center text-slate-500">Loading…</p> : rows.length === 0 ? (
        <p className="py-6 text-center text-slate-500">{q.trim() ? "No matching bills." : showCancelled ? "No supplier bills yet." : "No active supplier bills."}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((p) => (
            <li key={p.id} className="card">
              <button className="flex w-full items-start justify-between gap-3 text-left" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="min-w-0">
                  <span className="block font-semibold">{p.supplier_name}{p.invoice_no ? ` · #${p.invoice_no}` : ""}</span>
                  {p.cancelled_at ? <span className="mr-2 text-xs font-semibold text-red-700">Cancelled</span> :
                    p.revision > 0 && <span className="mr-2 text-xs font-semibold text-emerald-800">Edited</span>}
                  <span className="text-xs text-slate-500">
                    {formatDate(p.invoice_date || p.created_at)}
                    {" · "}{p.purchase_items.length} item(s), {p.purchase_items.reduce((s, l) => s + l.qty, 0)} pcs
                  </span>
                </span>
                <span className={`shrink-0 font-bold ${p.cancelled_at ? "text-slate-500 line-through" : ""}`}>{rupees(p.bill_total ?? p.total)}</span>
              </button>
              {open === p.id && (
                <PurchaseDetails key={p.revision} bill={p}
                  onEdit={() => { setEditing(p); window.scrollTo(0, 0); }}
                  onCancelled={() => reload("Bill cancelled. Stock reversed.")} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

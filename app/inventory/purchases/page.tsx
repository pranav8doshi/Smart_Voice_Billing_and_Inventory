"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";

type Purchase = {
  id: number; supplier_name: string; invoice_no: string | null; invoice_date: string | null; total: number;
  bill_total: number | null; source: string; created_at: string;
  purchase_items: { id: number; description: string; qty: number; rate: number | null; line_total: number | null;
    part_number: string | null; mrp: number | null; discount_pct: number | null }[];
};

/** Owner: history of supplier bills added to stock. */
export default function PurchasesPage() {
  return (
    <OwnerOnly>
      <Purchases />
    </OwnerOnly>
  );
}

function Purchases() {
  const [rows, setRows] = useState<Purchase[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    let query = supabaseBrowser()
      .from("purchases")
      .select("id, supplier_name, invoice_no, invoice_date, total, bill_total, source, created_at, purchase_items(id, description, qty, rate, line_total, part_number, mrp, discount_pct)")
      .order("id", { referencedTable: "purchase_items" })
      .order("created_at", { ascending: false })
      .limit(100);
    const term = q.trim().replace(/[%_,()]/g, "");
    if (term) query = query.or(`supplier_name.ilike.%${term}%,invoice_no.ilike.%${term}%`);
    query.then(({ data }) => alive && setRows((data ?? []) as Purchase[]));
    return () => {
      alive = false;
    };
  }, [q]);

  return (
    <div className="space-y-3 px-4 pb-6">
      <div className="flex items-center justify-between pt-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Supplier bills</h1>
        <Link href="/inventory/purchase" className="btn-primary !min-h-10 !px-3 text-sm">＋ New</Link>
      </div>
      <input className="input" placeholder="Search supplier or bill no." value={q} onChange={(e) => setQ(e.target.value)} />
      {!rows ? <p className="py-6 text-center text-slate-500">Loading…</p> : rows.length === 0 ? (
        <p className="py-6 text-center text-slate-500">No supplier bills yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((p) => (
            <li key={p.id} className="card">
              <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="min-w-0">
                  <span className="block font-semibold">{p.supplier_name}{p.invoice_no ? ` · #${p.invoice_no}` : ""}</span>
                  <span className="text-xs text-slate-500">
                    {p.invoice_date ? new Date(p.invoice_date).toLocaleDateString("en-IN") : new Date(p.created_at).toLocaleDateString("en-IN")}
                    {" · "}{p.purchase_items.length} item(s), {p.purchase_items.reduce((s, l) => s + l.qty, 0)} pcs
                    {p.source === "scan" ? " · scanned" : " · typed"}
                  </span>
                </span>
                <span className="shrink-0 font-bold">{rupees(p.bill_total ?? p.total)}</span>
              </button>
              {open === p.id && (
                <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100 text-sm">
                  {p.purchase_items.map((l) => (
                    <li key={l.id} className="flex justify-between gap-3 py-2">
                      <span className="min-w-0">
                        {l.description}
                        <span className="block text-xs text-slate-500">
                          {[l.part_number, l.mrp != null && `MRP ${rupees(l.mrp)}`,
                            l.discount_pct != null && `${l.discount_pct}% discount`].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        {l.qty} × {l.rate != null ? rupees(l.rate) : "—"}
                      </span>
                    </li>
                  ))}
                  {p.bill_total != null && Math.abs(Number(p.bill_total) - Number(p.total)) > 1 && (
                    <li className="py-2 text-xs text-slate-600">Buying rates total {rupees(p.total)}. The bill total can include taxes and rounding.</li>
                  )}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

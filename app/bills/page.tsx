"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";

type BillRow = {
  id: number; total: number; payment_mode: string; customer_name: string | null; created_at: string;
  bill_no?: number | null; bill_date?: string | null; balance_after?: number | null;
};

export default function BillsPage() {
  const [bills, setBills] = useState<BillRow[] | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    const term = q.trim();
    const run = (cols: string, numberCol: "bill_no" | "id") => {
      let query = supabaseBrowser().from("bills").select(cols).order("created_at", { ascending: false }).limit(100);
      if (/^\d+$/.test(term)) query = query.or(`${numberCol}.eq.${term},customer_phone.ilike.%${term}%`);
      else if (term) query = query.ilike("customer_name", `%${term.replace(/[%_,()]/g, "")}%`);
      return query;
    };
    run("id, total, payment_mode, customer_name, created_at, bill_no, bill_date, balance_after", "bill_no").then(async ({ data, error }) => {
      // Fallback before migration 0010 (no bill_no / bill_date columns yet).
      const rows = error ? (await run("id, total, payment_mode, customer_name, created_at", "id")).data : data;
      if (alive) setBills((rows ?? []) as unknown as BillRow[]);
    });
    return () => {
      alive = false;
    };
  }, [q]);

  return (
    <div>
      <h1 className="page-title">Bills</h1>
      <div className="px-4">
        <input className="input" placeholder="Bill no., customer name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        {!bills ? (
          <p className="py-6 text-center text-slate-500">Loading…</p>
        ) : bills.length === 0 ? (
          <p className="py-6 text-center text-slate-500">No bills yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {bills.map((b) => (
              <li key={b.id}>
                <Link href={`/bills/${b.id}`} className="card flex items-center justify-between">
                  <span>
                    <span className="block font-semibold">#{b.bill_no ?? b.id} {b.customer_name ?? ""}</span>
                    <span className="text-xs text-slate-500">
                      {new Date(b.bill_date ? `${b.bill_date}T00:00:00` : b.created_at).toLocaleDateString("en-IN")}
                      {Number(b.balance_after ?? 0) > 0 && <span className="text-amber-700"> · balance {rupees(b.balance_after)}</span>}
                    </span>
                  </span>
                  <span className="text-lg font-bold">{rupees(b.total)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

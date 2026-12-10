"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime, rupees } from "@/lib/format";

type BillRow = { id: number; total: number; payment_mode: string; customer_name: string | null; created_at: string };

export default function BillsPage() {
  const [bills, setBills] = useState<BillRow[] | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let query = supabaseBrowser()
      .from("bills")
      .select("id, total, payment_mode, customer_name, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    const term = q.trim();
    if (/^\d+$/.test(term)) query = query.or(`id.eq.${term},customer_phone.ilike.%${term}%`);
    else if (term) query = query.ilike("customer_name", `%${term.replace(/[%_,()]/g, "")}%`);
    query.then(({ data }) => setBills((data ?? []) as BillRow[]));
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
                    <span className="block font-semibold">#{b.id} {b.customer_name ?? ""}</span>
                    <span className="text-xs text-slate-500">{dateTime(b.created_at)} · {b.payment_mode.toUpperCase()}</span>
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

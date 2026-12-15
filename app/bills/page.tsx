"use client";
import Link from "next/link";
import { useState } from "react";
import { useSearch } from "@/lib/useSearch";
import { customerTerm } from "@/lib/search";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";

type BillRow = {
  id: number; total: number; payment_mode: string; customer_name: string | null; created_at: string;
  bill_no?: number | null; bill_date?: string | null; balance_after?: number | null;
};

async function fetchBills(term: string, signal: AbortSignal) {
  const run = (cols: string, numberCol: "bill_no" | "id") => {
    let query = supabaseBrowser().from("bills").select(cols).order("created_at", { ascending: false }).limit(100);
    if (/^\d+$/.test(term)) query = query.or(`${numberCol}.eq.${term},customer_phone.ilike.%${term}%`);
    else if (term) query = query.ilike("customer_name", `%${term.replace(/[%_,()]/g, "")}%`);
    return query.abortSignal(signal);
  };
  let result = await run("id, total, payment_mode, customer_name, created_at, bill_no, bill_date, balance_after", "bill_no");
  // Only retry legacy schemas when PostgreSQL reports a missing column.
  if (result.error?.code === "42703" && !signal.aborted) {
    result = await run("id, total, payment_mode, customer_name, created_at", "id");
  }
  if (result.error) throw result.error;
  return (result.data ?? []) as unknown as BillRow[];
}

export default function BillsPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const { rows: bills, loading, error } = useSearch(customerTerm(q), fetchBills);

  return (
    <div>
      <h1 className="page-title">Past Bills</h1>
      <div className="px-4">
        <input className="input" placeholder="Bill no., customer name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        {error ? <p role="alert" className="text-red-700">{error}</p> : loading ? (
          <p className="py-6 text-center text-slate-500">Loading…</p>
        ) : bills.length === 0 ? (
          <p className="py-6 text-center text-slate-500">No bills yet.</p>
        ) : (
          <>
          {/* Laptop: table */}
          <table className="mt-3 hidden w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-sm lg:table">
            <thead className="bg-slate-100 text-left text-xs text-slate-600">
              <tr>
                <th className="px-3 py-2">Bill No</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Customer</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">Balance due</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((b) => (
                <tr key={b.id} className="cursor-pointer border-t border-slate-100 hover:bg-emerald-50/50"
                  onClick={() => router.push(`/bills/${b.id}`)}>
                  <td className="px-3 py-2 font-semibold"><Link href={`/bills/${b.id}`}>#{b.bill_no ?? b.id}</Link></td>
                  <td className="px-3 py-2">{new Date(b.bill_date ? `${b.bill_date}T00:00:00` : b.created_at).toLocaleDateString("en-IN")}</td>
                  <td className="px-3 py-2">{b.customer_name ?? "Cash customer"}</td>
                  <td className="px-3 py-2 text-xs uppercase">{b.payment_mode}</td>
                  <td className="px-3 py-2 text-right font-semibold">{rupees(b.total)}</td>
                  <td className={`px-3 py-2 text-right ${Number(b.balance_after ?? 0) > 0 ? "text-amber-700" : "text-slate-400"}`}>
                    {Number(b.balance_after ?? 0) > 0 ? rupees(b.balance_after) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-3 space-y-2 lg:hidden">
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
          </>
        )}
      </div>
    </div>
  );
}

"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime, rupees } from "@/lib/format";

type Bill = {
  id: number; total: number; payment_mode: string; customer_name: string | null; customer_phone: string | null;
  created_at: string;
  bill_items: { id: number; description: string; qty: number; unit_price: number; line_total: number }[];
};

export default function BillPage() {
  const { id } = useParams<{ id: string }>();
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);

  useEffect(() => {
    supabaseBrowser()
      .from("bills")
      .select("id, total, payment_mode, customer_name, customer_phone, created_at, bill_items(id, description, qty, unit_price, line_total)")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => setBill(data as Bill | null));
  }, [id]);

  if (bill === undefined) return <p className="p-6 text-center">Loading…</p>;
  if (!bill) return <p className="p-6 text-center">Bill not found.</p>;

  return (
    <div className="px-4">
      <div className="card mt-5">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-xl font-bold">Bill #{bill.id}</h1>
            <p className="text-sm text-slate-500">{dateTime(bill.created_at)}</p>
            {(bill.customer_name || bill.customer_phone) && (
              <p className="text-sm">{bill.customer_name} {bill.customer_phone}</p>
            )}
          </div>
          <span className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-semibold uppercase">{bill.payment_mode}</span>
        </div>
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b text-left text-slate-500">
              <th className="py-2">Item</th><th className="py-2 text-right">Qty</th>
              <th className="py-2 text-right">Rate</th><th className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bill.bill_items.map((l) => (
              <tr key={l.id} className="border-b border-slate-100">
                <td className="py-2 pr-2">{l.description}</td>
                <td className="py-2 text-right">{l.qty}</td>
                <td className="py-2 text-right">{rupees(l.unit_price)}</td>
                <td className="py-2 text-right">{rupees(l.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-right text-2xl font-bold">{rupees(bill.total)}</p>
      </div>
      <div className="mt-4 flex gap-2">
        <Link href="/" className="btn-primary flex-1">Next customer</Link>
        <button className="btn-secondary" onClick={() => window.print()}>Print</button>
      </div>
    </div>
  );
}

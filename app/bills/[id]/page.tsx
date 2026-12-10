"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { SHOP_ADDRESS, SHOP_NAME, SHOP_TAGLINE } from "@/lib/config";

type Line = {
  id: number; description: string; qty: number; unit_price: number; line_total: number;
  part_number?: string | null; mrp?: number | null;
  items: { part_number: string | null; mrp: number | null } | null;
};
type Bill = {
  id: number; total: number; payment_mode: string; created_at: string;
  bill_no?: number | null; bill_date?: string | null;
  customer_name: string | null; customer_phone: string | null; customer_address?: string | null;
  items_total?: number | null; pkg_fwd?: number | null; scheme?: number | null;
  previous_balance?: number | null; received?: number | null; balance_after?: number | null;
  bill_items: Line[];
};

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function BillPage() {
  const { id } = useParams<{ id: string }>();
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);

  useEffect(() => {
    const sb = supabaseBrowser();
    const full = "id, total, payment_mode, created_at, customer_name, customer_phone, customer_address, "
      + "items_total, pkg_fwd, scheme, previous_balance, received, balance_after, bill_no, bill_date, "
      + "bill_items(id, description, qty, unit_price, line_total, part_number, mrp, items(part_number, mrp))";
    // Fallback select works before migration 0010 is run (no address / balance / snapshot columns yet).
    const basic = "id, total, payment_mode, created_at, customer_name, customer_phone, "
      + "bill_items(id, description, qty, unit_price, line_total, items(part_number, mrp))";
    sb.from("bills").select(full).eq("id", id).maybeSingle().then(async ({ data, error }) => {
      if (!error) return setBill(data as unknown as Bill | null);
      const r = await sb.from("bills").select(basic).eq("id", id).maybeSingle();
      setBill(r.data as unknown as Bill | null);
    });
  }, [id]);

  if (bill === undefined) return <p className="p-6 text-center">Loading…</p>;
  if (!bill) return <p className="p-6 text-center">Bill not found.</p>;

  const lines = bill.bill_items.map((l) => {
    const mrp = Number(l.mrp ?? l.items?.mrp ?? 0) || null;
    const rate = Number(l.unit_price);
    const disc = mrp && rate < mrp ? Math.round((1 - rate / mrp) * 10000) / 100 : 0;
    return { ...l, partCode: l.part_number ?? l.items?.part_number ?? "", mrpShown: mrp ?? rate, disc, amount: Number(l.line_total) };
  });

  // Bottom block (same as the shop's bill book): left = customer account, right = this bill.
  const gross = Number(bill.items_total ?? lines.reduce((s, l) => s + l.amount, 0));
  const pkg = Number(bill.pkg_fwd ?? 0);
  const scheme = Number(bill.scheme ?? 0);
  const thisBill = Number(bill.total);
  const previous = Number(bill.previous_balance ?? 0);
  const received = Number(bill.received ?? (bill.payment_mode === "credit" ? 0 : thisBill));
  const totalDue = previous + thisBill;
  const balance = Number(bill.balance_after ?? totalDue - received);

  const cell = "border-r border-slate-800 px-1.5 py-1 align-top last:border-r-0";
  const row = "flex justify-between gap-3";

  return (
    <div className="px-2 py-4 print:p-0">
      <div className="overflow-x-auto print:overflow-visible">
        <article className="mx-auto min-w-[560px] max-w-[800px] border-2 border-slate-800 bg-white text-[13px] leading-snug text-black print:max-w-none print:text-[12px]">
          {/* Shop header */}
          <header className="border-b-2 border-slate-800 px-3 py-2 text-center">
            <h1 className="text-2xl font-extrabold tracking-wide uppercase">{SHOP_NAME}</h1>
            {SHOP_TAGLINE && <p className="text-sm font-medium">{SHOP_TAGLINE}</p>}
            {SHOP_ADDRESS && <p className="text-xs">{SHOP_ADDRESS}</p>}
          </header>

          {/* Customer (left) and bill no / date (right) */}
          <section className="grid grid-cols-2 border-b-2 border-slate-800">
            <div className="border-r border-slate-800 px-3 py-2">
              <p><span className="font-semibold">Name:</span> {bill.customer_name || "Cash customer"}</p>
              <p><span className="font-semibold">Address:</span> {bill.customer_address || ""}</p>
              {bill.customer_phone && <p><span className="font-semibold">Mobile:</span> {bill.customer_phone}</p>}
            </div>
            <div className="px-3 py-2 text-right">
              <p><span className="font-semibold">Bill No:</span> {bill.bill_no ?? bill.id}</p>
              <p><span className="font-semibold">Date:</span> {new Date(bill.bill_date ? `${bill.bill_date}T00:00:00` : bill.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" })}</p>
            </div>
          </section>

          {/* Items */}
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b-2 border-slate-800 text-left">
                <th className={`${cell} w-8 text-center`}>S.No</th>
                <th className={`${cell} w-[22%]`}>Part Code</th>
                <th className={cell}>Product Name</th>
                <th className={`${cell} w-10 text-center`}>Qty</th>
                <th className={`${cell} w-16 text-right`}>MRP</th>
                <th className={`${cell} w-12 text-right`}>Disc %</th>
                <th className={`${cell} w-20 text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.id}>
                  <td className={`${cell} text-center`}>{i + 1}</td>
                  <td className={`${cell} break-all font-medium`}>{l.partCode}</td>
                  <td className={`${cell} uppercase`}>{l.description}</td>
                  <td className={`${cell} text-center`}>{l.qty}</td>
                  <td className={`${cell} text-right`}>{money(l.mrpShown)}</td>
                  <td className={`${cell} text-right`}>{l.disc ? money(l.disc) : "—"}</td>
                  <td className={`${cell} text-right`}>{money(l.amount)}</td>
                </tr>
              ))}
              {/* Empty space keeps the column lines running down the page, like a printed bill book. */}
              <tr className="h-24 print:h-48">
                {Array.from({ length: 7 }).map((_, i) => <td key={i} className={cell} />)}
              </tr>
            </tbody>
          </table>

          {/* Totals: left = customer account, right = this bill */}
          <section className="grid grid-cols-2 border-t-2 border-slate-800">
            <div className="border-r border-slate-800">
              <div className="space-y-0.5 border-b border-slate-800 px-3 py-1.5">
                <div className={row}><span>Previous Balance</span><span>{money(previous)}</span></div>
                <div className={row}><span>This Bill</span><span>{money(thisBill)}</span></div>
              </div>
              <div className="space-y-0.5 border-b border-slate-800 px-3 py-1.5">
                <div className={row}><span>Total Amount</span><span>{money(totalDue)}</span></div>
                <div className={row}><span>Receipts</span><span>{money(received)}</span></div>
              </div>
              <div className={`${row} px-3 py-1.5 font-semibold`}><span>Balance Amount</span><span>{money(balance)}</span></div>
            </div>
            <div>
              <div className="space-y-0.5 border-b border-slate-800 px-3 py-1.5">
                <div className={row}><span>Gross amount</span><span>{money(gross)}</span></div>
                <div className={row}><span>Pkg.&amp;Fwd.</span><span>{money(pkg)}</span></div>
              </div>
              <div className={`${row} border-b border-slate-800 px-3 py-[0.95rem]`}><span>Scheme</span><span>{money(scheme)}</span></div>
              <div className={`${row} px-3 py-1.5 text-base font-extrabold`}><span>Total Amount</span><span>{money(thisBill)}</span></div>
            </div>
          </section>

          <footer className="grid grid-cols-2 border-t-2 border-slate-800 text-xs">
            <div className="border-r border-slate-800 px-3 pt-8 pb-2">Customer Sign</div>
            <div className="px-3 pt-8 pb-2 text-right font-semibold">For {SHOP_NAME}</div>
          </footer>
        </article>
      </div>

      <div className="mx-auto mt-4 flex max-w-[800px] gap-2 print:hidden">
        <Link href="/" className="btn-primary flex-1">Next customer</Link>
        <button className="btn-secondary" onClick={() => window.print()}>🖨️ Print / PDF</button>
      </div>
    </div>
  );
}

"use client";
import { balanceLabel, paymentSummary } from "@/lib/payments";
import { Icon } from "@/components/Icon";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { SHOP_ADDRESS, SHOP_NAME, SHOP_TAGLINE } from "@/lib/config";

type Line = {
  id: number; description: string; qty: number; unit_price: number; line_total: number;
  part_number?: string | null; mrp?: number | null;
  items: { part_number: string | null; mrp: number | null; vehicle_models: string[] | null } | null;
};
type Bill = {
  id: number; total: number; payment_mode: string; created_at: string;
  bill_no?: number | null; bill_date?: string | null;
  customer_name: string | null; customer_phone: string | null; customer_address?: string | null;
  items_total?: number | null; pkg_fwd?: number | null; scheme?: number | null; round_off?: number | null;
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
      + "bill_items(id, description, qty, unit_price, line_total, part_number, mrp, items(part_number, mrp, vehicle_models))";
    // Fallback select works before migration 0010 is run (no address / balance / snapshot columns yet).
    const basic = "id, total, payment_mode, created_at, customer_name, customer_phone, "
      + "bill_items(id, description, qty, unit_price, line_total, items(part_number, mrp, vehicle_models))";
    // Newest columns first; fall back if a migration (0011 round off / 0010 balance) isn't installed yet.
    (async () => {
      for (const cols of [full.replace("bill_no, bill_date, ", "bill_no, bill_date, round_off, "), full, basic]) {
        const { data, error } = await sb.from("bills").select(cols).eq("id", id).maybeSingle();
        if (!error) return setBill(data as unknown as Bill | null);
      }
      setBill(null);
    })();
  }, [id]);

  if (bill === undefined) return <p className="p-6 text-center">Loading…</p>;
  if (!bill) return <p className="p-6 text-center">Bill not found.</p>;

  const lines = bill.bill_items.map((l) => {
    const mrp = Number(l.mrp ?? l.items?.mrp ?? 0) || null;
    const rate = Number(l.unit_price);
    const disc = mrp && rate < mrp ? Math.round((1 - rate / mrp) * 10000) / 100 : 0;
    return {
      ...l,
      partCode: l.part_number ?? l.items?.part_number ?? "",
      model: l.items?.vehicle_models?.join(", ") ?? "",
      mrpShown: mrp ?? rate,
      disc,
      amount: Number(l.line_total),
    };
  });

  // Totals: gross → Pkg/Scheme/Round off (only if not 0) → Bill Total; account box: previous + this bill = net due.
  const gross = Number(bill.items_total ?? lines.reduce((s, l) => s + l.amount, 0));
  const pkg = Number(bill.pkg_fwd ?? 0);
  const scheme = Number(bill.scheme ?? 0);
  const roundOff = Number(bill.round_off ?? 0);
  const thisBill = Number(bill.total);
  const previous = Number(bill.previous_balance ?? 0);
  // Legacy bills without a recorded payment used the payment mode to imply full payment.
  const savedReceived = bill.received ?? (bill.payment_mode === "credit" ? 0 : thisBill);
  const { payable, received, balanceAfter } = paymentSummary(previous, thisBill, String(savedReceived));
  const balance = Number(bill.balance_after ?? balanceAfter);

  const date = new Date(bill.bill_date ? `${bill.bill_date}T00:00:00` : bill.created_at)
    .toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
  const totalQty = lines.reduce((s, l) => s + l.qty, 0);
  const th = "border-r border-slate-400 px-2 py-1.5 font-semibold last:border-r-0";
  const td = "border-r border-slate-300 px-2 py-1 align-top last:border-r-0";
  const line = "flex justify-between gap-6 tabular-nums";

  return (
    <div className="px-2 py-4 print:p-0">
      <div className="overflow-x-auto print:overflow-visible">
        <article className="mx-auto min-w-[560px] max-w-[800px] border-2 border-slate-900 bg-white text-[13px] leading-snug text-slate-900 [print-color-adjust:exact] print:max-w-none print:text-[12px]">
          {/* Shop */}
          <header className="border-b border-slate-900 px-4 py-3 text-center">
            <h1 className="text-2xl font-extrabold tracking-wide uppercase">{SHOP_NAME}</h1>
            {SHOP_TAGLINE && <p className="text-sm">{SHOP_TAGLINE}</p>}
            {SHOP_ADDRESS && <p className="text-xs text-slate-700">{SHOP_ADDRESS}</p>}
          </header>

          {/* Bill to (left) · Bill no / date (right) */}
          <section className="grid grid-cols-[1fr_auto] gap-6 border-b border-slate-900 px-4 py-2.5">
            <div className="space-y-0.5">
              <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Bill to</p>
              <p className="text-[15px] font-semibold">{bill.customer_name || "Cash customer"}</p>
              {bill.customer_address && <p>{bill.customer_address}</p>}
              {bill.customer_phone && <p>Mobile: {bill.customer_phone}</p>}
            </div>
            <dl className="grid grid-cols-[auto_auto] content-start gap-x-3 gap-y-0.5 text-right">
              <dt className="text-slate-500">Bill No</dt><dd className="font-semibold">{bill.bill_no ?? bill.id}</dd>
              <dt className="text-slate-500">Date</dt><dd className="font-semibold">{date}</dd>
            </dl>
          </section>

          {/* Items */}
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-slate-900 bg-slate-100 text-left text-xs uppercase">
                <th className={`${th} w-9 text-center`}>#</th>
                <th className={`${th} w-[20%]`}>Part No.</th>
                <th className={th}>Part Name</th>
                <th className={`${th} w-[16%]`}>Model</th>
                <th className={`${th} w-12 text-center`}>Qty</th>
                <th className={`${th} w-20 text-right`}>MRP</th>
                <th className={`${th} w-14 text-right`}>Disc %</th>
                <th className={`${th} w-24 text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.id} className="border-b border-slate-200">
                  <td className={`${td} text-center text-slate-500`}>{i + 1}</td>
                  <td className={`${td} font-mono text-[12px] break-all`}>{l.partCode}</td>
                  <td className={`${td} uppercase`}>{l.description}</td>
                  <td className={`${td} uppercase`}>{l.model || "—"}</td>
                  <td className={`${td} text-center tabular-nums`}>{l.qty}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(l.mrpShown)}</td>
                  <td className={`${td} text-right tabular-nums`}>{l.disc ? money(l.disc) : "—"}</td>
                  <td className={`${td} text-right font-medium tabular-nums`}>{money(l.amount)}</td>
                </tr>
              ))}
              {/* Empty space keeps the column lines running down the page, like a printed bill book. */}
              <tr className="h-20 print:h-40">
                {Array.from({ length: 8 }).map((_, i) => <td key={i} className={td} />)}
              </tr>
            </tbody>
          </table>

          {/* Totals: left = account summary, right = this bill */}
          <section className="grid grid-cols-2 gap-6 border-t border-slate-900 px-4 py-3">
            <div className="space-y-3">
              <p className="text-slate-600">Items: <b className="text-slate-900">{lines.length}</b> &nbsp;·&nbsp; Qty: <b className="text-slate-900">{totalQty}</b></p>
              <div className="w-full max-w-72 space-y-1">
                <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Bill Breakdown</p>
                <div className={line}><span>Gross Amount</span><span>{money(gross)}</span></div>
                {pkg !== 0 && <div className={line}><span>Pkg.&amp;Fwd.</span><span>{money(pkg)}</span></div>}
                {scheme !== 0 && <div className={line}><span>Scheme</span><span>- {money(scheme)}</span></div>}
                {roundOff !== 0 && <div className={line}><span>Round Off</span><span>{roundOff > 0 ? "+" : ""}{money(roundOff)}</span></div>}
                <div className={`${line} mt-2 items-baseline rounded border-2 border-slate-900 px-3 py-2`}>
                  <span className="text-sm font-bold uppercase">Bill Total</span>
                  <span className="text-xl font-extrabold">₹ {money(thisBill)}</span>
                </div>
              </div>
            </div>
            <div className="ml-auto w-full max-w-72 self-start space-y-1 rounded border border-slate-400 px-3 py-2">
              <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Payment Summary · {bill.payment_mode}</p>
              <div className={line}><span>Previous Balance</span><span>{money(previous)}</span></div>
              <div className={line}><span>Current Bill Total</span><span>{money(thisBill)}</span></div>
              <div className={line}><span>Total Payable</span><span>₹ {money(payable)}</span></div>
              <div className={line}><span>Amount Received</span><span>₹ {money(Number(received))}</span></div>
              <div className={[line, "border-t border-slate-300 pt-1 font-bold", balance > 0 ? "text-red-700" : "text-emerald-700"].join(" ")}>
                <span>{balanceLabel(balance)}</span><span>₹ {money(Math.abs(balance))}</span>
              </div>
            </div>
          </section>

          <footer className="grid grid-cols-2 border-t border-slate-900 px-4 pt-10 pb-2 text-xs">
            <span className="border-t border-slate-400 pt-1 mr-auto pr-10">Customer Sign</span>
            <span className="ml-auto border-t border-slate-400 pt-1 pl-10 text-right font-semibold">For {SHOP_NAME}</span>
          </footer>
          <p className="border-t border-slate-200 py-1.5 text-center text-[11px] text-slate-500">Thank you! Visit again.</p>
        </article>
      </div>

      <div className="mx-auto mt-4 flex max-w-[800px] gap-2 print:hidden">
        <Link href="/" className="btn-primary flex-1">Next customer</Link>
        <button className="btn-secondary" onClick={() => window.print()}><Icon name="printer" size={18} /> Print / PDF</button>
      </div>
    </div>
  );
}

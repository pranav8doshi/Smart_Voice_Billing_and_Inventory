"use client";

import { useState } from "react";
import { salesReport, type Insights } from "@/lib/dashboard";
import { rupees } from "@/lib/format";

const shortDate = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const date = (iso: string) => shortDate.format(new Date(iso));
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const percent = (value: number, total: number) => total ? value * 100 / total : 0;

export function SalesCharts({ data }: { data: Insights }) {
  const [days, setDays] = useState<7 | 30>(7);
  const [selected, setSelected] = useState<string | null>(null);
  const { current, sales, average, bills, peak, change, modes } = salesReport(data.daily, data.first_day, days);
  const day = current.find(row => row.day === selected) ?? current[current.length - 1];
  const ceiling = Math.ceil(peak / 100) * 100 || 100;
  const previous = change === null ? null : (change > 0 ? "+" : "") + change + "% vs prior " + days + " days";

  return <section className="card min-w-0 lg:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-semibold">Sales trend</h2>
        <p className="text-xs text-slate-500">{date(current[0].day)} – {date(current[current.length - 1].day)} · By checkout date</p>
      </div>
      <div className="flex rounded-lg bg-slate-100 p-1">
        {([7, 30] as const).map(n => <button key={n} aria-pressed={days === n}
          className={"min-h-9 rounded-md px-3 text-sm font-semibold " + (days === n ? "bg-white text-emerald-800 shadow-sm" : "text-slate-600")}
          onClick={() => { setDays(n); setSelected(null); }}>{n} days</button>)}
      </div>
    </div>
    <div className="mt-3 grid min-w-0 gap-5 md:grid-cols-[minmax(0,2fr)_minmax(14rem,1fr)]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <strong className="text-2xl tracking-tight">{rupees(sales)}</strong>
          {previous && <span className={"rounded-md px-2 py-1 text-xs font-semibold " +
            (change! < 0 ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800")}>{previous}</span>}
        </div>
        <p className="text-sm text-slate-600">{bills} bills · {rupees(average)} average bill</p>
        <div className="relative mt-5 mb-8 ml-14 h-36">
          {[1, .5, 0].map(level => <div key={level} aria-hidden="true"
            style={{ bottom: level * 100 + "%" }} className="absolute inset-x-0 border-t border-dashed border-slate-200">
            <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] whitespace-nowrap text-slate-500">₹{compact.format(ceiling * level)}</span>
          </div>)}
          <div className="absolute inset-0 flex">
            {current.map((r, i) => {
              const active = r.day === day.day;
              const caption = date(r.day) + " · " + rupees(r.sales) + " · " + r.bills + " bills";
              return <button key={r.day} aria-label={caption} title={caption} aria-pressed={active}
                onClick={() => setSelected(r.day)} onFocus={() => setSelected(r.day)}
                className="relative flex min-w-0 flex-1 items-end justify-center rounded-sm hover:bg-emerald-50 focus-visible:outline-emerald-800">
                <span className={"w-2/3 max-w-12 rounded-t-sm " + (r.sales === 0 ? "bg-slate-300" : active ? "bg-emerald-900" : "bg-emerald-500")}
                  style={{ height: r.sales ? `max(3px, ${percent(r.sales, ceiling)}%)` : "2px" }} />
                {(days === 7 || i % 7 === 1) && <span className="absolute top-full mt-1 text-[11px] whitespace-nowrap text-slate-500">
                  {days === 7 ? r.day.slice(-2) : date(r.day)}
                </span>}
              </button>;
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-slate-50 px-3 py-2 text-sm">
          <select aria-label="Inspect sales for a day" value={day.day} onChange={e => setSelected(e.target.value)}
            className="min-h-8 rounded border border-slate-200 bg-white px-2 font-medium">
            {current.map(r => <option key={r.day} value={r.day}>{date(r.day)}</option>)}
          </select>
          <span aria-live="polite">{day.bills} bills · <b>{rupees(day.sales)}</b></span>
        </div>
        {data.first_day && data.first_day > current[0].day &&
          <p className="mt-2 text-xs text-slate-500">First recorded bill on {date(data.first_day)}.</p>}
      </div>
      <div className="border-t border-slate-200 pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-5">
        <h3 className="font-semibold">Sales by bill type</h3>
        <p className="mt-1 text-xs text-slate-500">Billed amounts over {days} days, including unpaid amounts.</p>
        <div className="my-5 flex h-4 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          {modes.map(m => <span key={m.label} className={m.color} style={{ width: percent(m.amount, sales) + "%" }} />)}
        </div>
        {sales ? modes.map(m => <div key={m.label} className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-3 text-sm">
          <span className={"size-2.5 rounded-full " + m.color} />{m.label}
          <span className="text-xs text-slate-500">{Math.round(percent(m.amount, sales))}%</span>
          <strong className="ml-auto tabular-nums">{rupees(m.amount)}</strong>
        </div>) : <p className="text-sm text-slate-500">No billed sales in this period.</p>}
      </div>
    </div>
  </section>;
}

export function StockHealth({ products, out, low }: { products: number; out: number; low: number }) {
  const healthy = products - out - low;
  const red = percent(out, products);
  const amber = percent(out + low, products);
  return <section className="card">
    <h2 className="font-semibold">Stock levels</h2>
    <div className="mt-4 flex flex-wrap items-center gap-5">
      <div aria-hidden="true" className="grid size-28 place-items-center rounded-full sm:size-36"
        style={{ background: products ? `conic-gradient(#dc2626 ${red}%, #f59e0b ${red}% ${amber}%, #059669 ${amber}%)` : "#e2e8f0" }}>
        <div className="grid size-20 content-center rounded-full bg-white text-center sm:size-24">
          <b className="text-xl">{products}</b><span className="text-xs text-slate-500">parts</span>
        </div>
      </div>
      <ul className="min-w-36 flex-1 text-sm">
        {([["Out of stock",out,"bg-red-600"],["Below minimum",low,"bg-amber-500"],["At or above min.",healthy,"bg-emerald-600"]] as const)
          .map(([label, count, color]) => <li className="flex items-center gap-2 py-2" key={label}>
            <span className={"size-2.5 rounded-full " + color} />{label}<strong className="ml-auto">{count}</strong>
          </li>)}
      </ul>
    </div>
  </section>;
}

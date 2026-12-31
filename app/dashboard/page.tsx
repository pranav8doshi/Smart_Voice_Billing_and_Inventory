"use client";
import { useEffect, useState, type ReactNode } from "react";
import { OwnerOnly } from "@/components/Nav";
import { ShopReports } from "@/components/ShopReports";
import Link from "next/link";
import { SalesCharts, StockHealth } from "@/components/DashboardCharts";
import type { Insights } from "@/lib/dashboard";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";
import { SLOW_MOVER_MIN_SALES, VELOCITY_WINDOW_DAYS } from "@/lib/config";

type Row = {
  id: number; brand: string; description: string; qty: number; min_qty?: number;
  sold_window?: number; days_cover?: number; value_cost?: number;
};
type Dashboard = Insights & {
  today: { bills: number; total: number };
  stock_value_cost: number;
  stock_value_retail: number;
  out_of_stock: Row[];
  below_min: Row[];
  runs_out_soon: Row[];
  top_movers: Row[];
  dead_stock: Row[];
  lost_sales: { label: string; reason: string; times: number }[];
};
type Accuracy = { day: string; bills: number; ai_proposed: number; ai_kept: number; manual_added: number; zero_edit_bills: number };

export default function DashboardPage() {
  return (
    <OwnerOnly>
      <DashboardInner />
    </OwnerOnly>
  );
}

function DashboardInner() {
  const [d, setD] = useState<Dashboard | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [filter, setFilter] = useState<"all" | "selling" | "out" | "low">("all");
  const [expanded, setExpanded] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    sb.rpc("dashboard", { p_window_days: VELOCITY_WINDOW_DAYS, p_slow_min_sales: SLOW_MOVER_MIN_SALES })
      .then(({ data, error }) => (error ? setErr(error.message) : setD(data as Dashboard)));
  }, []);

  if (err) return <p className="p-6 text-red-700">{err}</p>;
  if (!d) return <p className="p-6 text-center">Loading…</p>;

  const all = [...d.out_of_stock, ...d.below_min];
  const selling = all.filter(r => Number(r.sold_window) > 0).sort((a,b) => Number(b.sold_window) - Number(a.sold_window));
  const reorder = { all, selling, out: d.out_of_stock, low: d.below_min }[filter];
  const reorderText = "Order list:\n" + reorder.map((r) => `• ${r.brand} ${r.description} (have ${r.qty}, min ${r.min_qty})`).join("\n");
  async function shareReorder() {
    if (navigator.share) await navigator.share({ text: reorderText }).catch(() => {});
    else await navigator.clipboard.writeText(reorderText);
  }

  return (
    <div className="space-y-4 px-4 pb-6 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0 lg:px-6">
      <h1 className="page-title !px-0 lg:col-span-2">Dashboard</h1>
      <ShopReports />

      <div className="grid grid-cols-2 gap-3 lg:col-span-2 xl:grid-cols-4">
        <Stat label="Today's sales" value={rupees(d.today.total)} sub={`${d.today.bills} bills`} />
        <Stat label="Stock value (cost)" value={rupees(d.stock_value_cost)} sub={`Retail ${rupees(d.stock_value_retail)}${d.missing_cost ? " · Missing costs for " + d.missing_cost : ""}`} />
        <Link href="/customers" className="grid rounded-xl hover:ring-2 hover:ring-emerald-600">
          <Stat label="Customer dues" value={rupees(d.accounts.due)} sub={`${d.accounts.customers} customers · View accounts →`} />
        </Link>
        <Stat label="Customer advances" value={rupees(d.accounts.advance)} sub="Credit held for customers" />
      </div>

      <SalesCharts data={d} />
      <StockHealth products={d.products} out={d.out_of_stock.length} low={d.below_min.length} />
      <Section title={`Top sellers (${VELOCITY_WINDOW_DAYS} days)`}>
        {d.top_movers.length === 0 ? <p className="text-sm text-slate-500">No sales yet.</p> :
          <ol className="max-h-52 space-y-3 overflow-y-auto pr-1">
            {d.top_movers.map(r => <li key={r.id}>
              <div className="mb-1 flex justify-between gap-2 text-sm">
                <span className="truncate" title={r.brand + " " + r.description}>{r.brand} {r.description}</span>
                <span className="shrink-0"><b>{r.sold_window} sold</b> · {r.qty} left</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-emerald-600" style={{ width: Number(r.sold_window) * 100 / Number(d.top_movers[0].sold_window) + "%" }} />
              </div>
            </li>)}
          </ol>}
      </Section>

      <Section title={`Reorder now (${reorder.length})`}
        action={reorder.length > 0 ? <button className="text-sm text-emerald-700 underline" onClick={shareReorder}>Share list</button> : null}>
        <div className="mb-2 flex flex-wrap gap-1">
          {([["all","All"],["selling",`Sold in ${VELOCITY_WINDOW_DAYS} days (${selling.length})`],["out","Out"],["low","Low"]] as const)
            .map(([key, text]) => <button key={key} aria-pressed={filter === key}
              onClick={() => { setFilter(key); setExpanded(false); }}
              className={"min-h-9 rounded-lg px-2 text-xs font-semibold " + (filter === key ? "bg-emerald-700 text-white" : "bg-slate-100")}>{text}</button>)}
        </div>
        <List rows={expanded ? reorder : reorder.slice(0, 6)} empty="No parts in this group."
          right={(r) => <span className={r.qty <= 0 ? "text-red-600" : "text-amber-700"}>{r.qty} / min {r.min_qty}</span>} />
        {reorder.length > 6 && <button className="mt-2 min-h-10 w-full rounded-lg bg-slate-50 text-sm font-semibold text-emerald-800"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Show fewer" : "Show all " + reorder.length}</button>}
      </Section>

      <Section title="Runs out within 14 days">
        <List rows={d.runs_out_soon} right={(r) => `${r.days_cover} days`}
          empty={`Needs ${SLOW_MOVER_MIN_SALES}+ sales in 90 days to predict.`} />
      </Section>

      <Section title="Lost sales (asked for, not sold, 30 days)">
        {d.lost_sales.length === 0 ? <p className="text-sm text-slate-500">None recorded.</p> : (
          <ul className="divide-y divide-slate-100 text-sm">
            {d.lost_sales.map((l, i) => (
              <li key={i} className="flex justify-between gap-3 py-2">
                <span>{l.label} <span className="text-xs text-slate-500">({l.reason === "out_of_stock" ? "out of stock" : "not carried"})</span></span>
                <span className="font-semibold">×{l.times}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="No sales in 90 days · Top 30 by value">
        <p className="text-xs text-slate-500">Includes new items. Uses MRP when cost is missing.</p>
        <List rows={d.dead_stock} right={(r) => rupees(r.value_cost)} empty="None." />
      </Section>

      <details className="card lg:col-span-2" onToggle={e => setAdvanced(e.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Advanced reports</summary>
        {advanced && <AccuracyReport />}
      </details>
    </div>
  );
}

function AccuracyReport() {
  const [acc, setAcc] = useState<Accuracy[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    supabaseBrowser().rpc("ai_accuracy", { p_days: 30 }).then(({ data, error }) => {
      if (!alive) return;
      if (error) setFailed(true);
      else setAcc((data ?? []) as Accuracy[]);
    });
    return () => { alive = false; };
  }, []);
  if (failed) return <p role="alert">Could not load AI accuracy.</p>;
  if (!acc) return <p role="status">Loading…</p>;
  const t = acc.reduce(
    (a, r) => ({
      proposed: a.proposed + Number(r.ai_proposed), kept: a.kept + Number(r.ai_kept),
      manual: a.manual + Number(r.manual_added), bills: a.bills + Number(r.bills), zero: a.zero + Number(r.zero_edit_bills),
    }),
    { proposed: 0, kept: 0, manual: 0, bills: 0, zero: 0 },
  );
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

  return (
    <div className="mt-3">
      <h2 className="mb-2 text-sm font-semibold">AI accuracy (30 days)</h2>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="AI items kept" value={pct(t.kept, t.proposed)} />
        <Stat label="Found by AI" value={pct(t.kept, t.kept + t.manual)} />
        <Stat label="Bills, no edits" value={pct(t.zero, t.bills)} />
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card min-w-0 !p-3 sm:!p-4">
      <p className="section-title">{label}</p>
      <p className="mt-1 text-base font-semibold tracking-tight text-slate-900 tabular-nums sm:text-xl [overflow-wrap:anywhere]">{value}</p>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card min-w-0">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function List({ rows, right, empty }: { rows: Row[]; right: (r: Row) => ReactNode; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {rows.map((r) => (
        <li key={r.id} className="flex justify-between gap-3 py-2">
          <span className="min-w-0 truncate">{r.brand} {r.description}</span>
          <span className="shrink-0 font-medium">{right(r)}</span>
        </li>
      ))}
    </ul>
  );
}

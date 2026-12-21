"use client";
import { useEffect, useState, type ReactNode } from "react";
import { OwnerOnly } from "@/components/Nav";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { rupees } from "@/lib/format";
import { SLOW_MOVER_MIN_SALES, VELOCITY_WINDOW_DAYS } from "@/lib/config";

type Row = {
  id: number; brand: string; description: string; qty: number; min_qty?: number;
  sold_window?: number; days_cover?: number; value_cost?: number;
};
type Dashboard = {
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
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    sb.rpc("dashboard", { p_window_days: VELOCITY_WINDOW_DAYS, p_slow_min_sales: SLOW_MOVER_MIN_SALES })
      .then(({ data, error }) => (error ? setErr(error.message) : setD(data as Dashboard)));
  }, []);

  if (err) return <p className="p-6 text-red-700">{err}</p>;
  if (!d) return <p className="p-6 text-center">Loading…</p>;

  const reorder = [...d.out_of_stock, ...d.below_min];
  const reorderText = "Order list:\n" + reorder.map((r) => `• ${r.brand} ${r.description} (have ${r.qty})`).join("\n");
  async function shareReorder() {
    if (navigator.share) await navigator.share({ text: reorderText }).catch(() => {});
    else await navigator.clipboard.writeText(reorderText);
  }

  return (
    <div className="space-y-4 px-4 pb-6 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0 lg:px-6">
      <h1 className="page-title !px-0 lg:col-span-2">Dashboard</h1>

      <div className="grid grid-cols-2 gap-3 lg:col-span-2">
        <Stat label="Today's sales" value={rupees(d.today.total)} sub={`${d.today.bills} bills`} />
        <Stat label="Stock value (cost)" value={rupees(d.stock_value_cost)} sub={`retail ${rupees(d.stock_value_retail)}`} />
      </div>

      <Section title={`Reorder now (${reorder.length})`}
        action={reorder.length > 0 ? <button className="text-sm text-emerald-700 underline" onClick={shareReorder}>Share list</button> : null}>
        <List rows={reorder} empty="Nothing below minimum."
          right={(r) => <span className={r.qty <= 0 ? "text-red-600" : "text-amber-700"}>{r.qty} / min {r.min_qty}</span>} />
      </Section>

      <Section title="Runs out within 14 days">
        <List rows={d.runs_out_soon} right={(r) => `${r.days_cover} days`}
          empty={`Needs ${SLOW_MOVER_MIN_SALES}+ sales in 90 days to predict.`} />
      </Section>

      <Section title={`Top sellers (${VELOCITY_WINDOW_DAYS} days)`}>
        <List rows={d.top_movers} right={(r) => `${r.sold_window} sold · ${r.qty} left`} empty="No sales yet." />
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

      <Section title="Dead stock (no sale in 90 days)">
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
    <div className="card">
      <p className="section-title">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</p>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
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

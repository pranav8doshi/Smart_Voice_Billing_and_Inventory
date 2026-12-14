"use client";
import { Icon } from "@/components/Icon";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { StockGrid } from "@/components/StockGrid";
import { useIsDesktop } from "@/lib/useIsDesktop";
import { ItemForm } from "@/components/ItemForm";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel, rupees } from "@/lib/format";
import { normalizeText } from "@/lib/text/normalize";

type Filter = "all" | "low" | "out" | "retired";
type Row = {
  id: number; brand: string; description: string; vehicle_models: string[]; part_number: string | null;
  mrp: number; qty: number; min_qty: number; search_text: string; active: boolean;
};

async function fetchRows(): Promise<Row[]> {
  const { data } = await supabaseBrowser()
    .from("items")
    .select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty, search_text, active")
    .order("brand")
    .order("description")
    .limit(5000);
  return (data ?? []).map((r) => ({ ...r, id: Number(r.id), mrp: Number(r.mrp) })) as Row[];
}

/** Everyone sees available quantities; only the owner can change stock or item details. */
export default function InventoryPage() {
  const isOwner = useAuth().profile.role === "owner";
  const desktop = useIsDesktop();
  return desktop ? <DesktopStock isOwner={isOwner} /> : <Inventory isOwner={isOwner} />;
}

/** Laptop: the whole stock as a spreadsheet (owner edits cells in place; staff read-only). */
function DesktopStock({ isOwner }: { isOwner: boolean }) {
  const link = "inline-flex h-9 items-center gap-2 rounded-lg shadow-sm border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50";
  return (
    <div className="space-y-3 px-6 pt-5 pb-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-4 text-2xl font-semibold tracking-tight text-slate-900">Stock</h1>
        {isOwner && (
          <>
            <Link href="/inventory/purchase" className="inline-flex h-9 items-center gap-2 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800"><Icon name="inbox" size={18} /> Stock in from supplier bill</Link>
            <Link href="/inventory/excel" className={link}><Icon name="table" size={18} /> Excel import / export</Link>
            <Link href="/inventory/quantity" className={link}><Icon name="numbers" size={18} /> Edit quantities</Link>
          </>
        )}
      </div>
      <StockGrid editable={isOwner} />
    </div>
  );
}

function Inventory({ isOwner }: { isOwner: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    fetchRows().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [reload]);

  const active = (rows ?? []).filter((r) => r.active);
  const terms = normalizeText(q).split(" ").filter(Boolean);
  const visible = (filter === "retired" ? (rows ?? []).filter((r) => !r.active) : active).filter((r) => {
    if (filter === "out" && r.qty > 0) return false;
    if (filter === "low" && !(r.qty > 0 && r.qty < r.min_qty)) return false;
    return terms.every((t) => r.search_text.includes(t));
  });
  const counts = {
    out: active.filter((r) => r.qty <= 0).length,
    low: active.filter((r) => r.qty > 0 && r.qty < r.min_qty).length,
    retired: (rows ?? []).length - active.length,
  };
  const tabs: [Filter, string][] = [
    ["all", `All (${active.length})`], ["low", `Low (${counts.low})`], ["out", `Out (${counts.out})`],
    ...(isOwner ? [["retired", `Retired (${counts.retired})`] as [Filter, string]] : []),
  ];
  const done = () => {
    setEditing(null);
    setAdding(false);
    setReload((n) => n + 1);
  };

  return (
    <div>
      <h1 className="page-title">Stock</h1>
      <div className="space-y-3 px-4">
        {isOwner && (
          <div className="space-y-2">
            <Link href="/inventory/purchase" className="btn-primary w-full"><Icon name="inbox" size={18} /> Stock in from supplier bill</Link>
            <div className="grid grid-cols-2 gap-2">
              <Link href="/inventory/quantity" className="btn-secondary !px-3 text-sm"><Icon name="numbers" size={18} /> Edit quantities</Link>
              <Link href="/inventory/excel" className="btn-secondary !px-3 text-sm"><Icon name="table" size={18} /> Excel import / export</Link>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Link href="/inventory/bulk" className="btn-secondary !px-3 text-sm"><Icon name="edit" size={18} /> Edit stock information</Link>
              <button className="btn-secondary !px-3 text-sm" onClick={() => setAdding(true)}>＋ Add new item</button>
            </div>
          </div>
        )}
        <input className="input" placeholder="Search company, part, model…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className={`grid gap-2 ${isOwner ? "grid-cols-4" : "grid-cols-3"}`}>
          {tabs.map(([f, label]) => (
            <button key={f} onClick={() => setFilter(f)}
              className={`min-h-11 rounded-xl border text-xs font-semibold ${filter === f ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white"}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {isOwner ? "Tap an item to change its stock or edit all its details." : "Available quantity of each part (view only)."}
        </p>
        {!rows ? (
          <p className="py-6 text-center text-slate-500">Loading…</p>
        ) : (
          <>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
              <span className="min-w-0 flex-1">Item</span>
              <span className="w-20 shrink-0 text-right">MRP</span>
              <span className="w-14 shrink-0 text-right">Stock</span>
            </div>
            <ul className="divide-y divide-slate-100">
              {visible.slice(0, 300).map((r) => {
                const models = r.vehicle_models.filter((m) => m !== "ALL").join(", ");
                const sub = [r.part_number, models].filter(Boolean).join(" · ");
                return (
                  <li key={r.id}>
                    <button type="button" disabled={!isOwner} onClick={() => setEditing(r)}
                      className={`flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left disabled:cursor-default ${isOwner ? "active:bg-emerald-50" : ""} ${r.active ? "" : "opacity-50"}`}>
                      <div className="min-w-0 flex-1">
                        <p className={`line-clamp-2 text-sm leading-snug ${r.active ? "" : "line-through"}`}>
                          <span className="font-semibold">{r.brand}</span> {r.description}
                        </p>
                        {sub && <p className="truncate text-xs text-slate-500">{sub}</p>}
                      </div>
                      <span className="w-20 shrink-0 text-right text-sm font-medium tabular-nums">{rupees(r.mrp)}</span>
                      <span className="flex w-14 shrink-0 justify-end">
                        <span className={r.qty <= 0 ? "badge-danger" : r.qty < r.min_qty ? "badge-warning" : "badge-neutral"}>{r.qty <= 0 ? "Out" : r.qty}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {visible.length === 0 && <li className="p-4 text-center text-sm text-slate-500">No items.</li>}
            </ul>
            {visible.length > 300 && <p className="border-t border-slate-100 p-3 text-center text-sm text-slate-500">Showing 300 of {visible.length}, refine search</p>}
          </div>
          </>
        )}
      </div>

      {isOwner && editing && <ItemSheet item={editing} onClose={() => setEditing(null)} onSaved={done} />}
      {isOwner && adding && (
        <Sheet title="Add new item" onClose={() => setAdding(false)}>
          <ItemForm itemId={null} onSaved={done} onCancel={() => setAdding(false)} />
        </Sheet>
      )}
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-30 flex items-end bg-black/40 lg:items-center lg:justify-center" onClick={onClose}>
      <div className="max-h-[92dvh] w-full space-y-3 overflow-y-auto rounded-t-3xl bg-white lg:max-w-2xl lg:rounded-3xl p-5 pb-8" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

function ItemSheet({ item, onClose, onSaved }: { item: Row; onClose: () => void; onSaved: () => void }) {
  const [tab, setTab] = useState<"stock" | "details">("stock");
  const tabCls = (on: boolean) =>
    `min-h-11 rounded-xl border font-semibold ${on ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300"}`;
  return (
    <Sheet title={itemLabel(item)} onClose={onClose}>
      <div className="grid grid-cols-2 gap-2">
        <button className={tabCls(tab === "stock")} onClick={() => setTab("stock")}>Stock</button>
        <button className={tabCls(tab === "details")} onClick={() => setTab("details")}>All details</button>
      </div>
      {tab === "stock" ? <StockForm item={item} onClose={onClose} onSaved={onSaved} /> : (
        <ItemForm itemId={item.id} onSaved={onSaved} onCancel={onClose} />
      )}
    </Sheet>
  );
}

function StockForm({ item, onClose, onSaved }: { item: Row; onClose: () => void; onSaved: () => void }) {
  const [mode, setMode] = useState<"purchase" | "adjust">("purchase");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setErr(null);
    const n = Number(amount);
    if (!amount.trim() || !Number.isInteger(n) || (mode === "purchase" && n <= 0) || (mode === "adjust" && n < 0)) {
      return setErr("Enter a whole number.");
    }
    const delta = mode === "purchase" ? n : n - item.qty; // adjust = set to counted qty
    if (delta === 0) return onClose();
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("change_stock", {
      p_item_id: item.id, p_delta: delta, p_reason: mode, p_note: note || null,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    onSaved();
  }

  const tab = (on: boolean) =>
    `min-h-11 rounded-xl border text-sm font-semibold ${on ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300"}`;

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">Current stock: <b className="text-lg text-slate-900">{item.qty}</b></p>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => setMode("purchase")} className={tab(mode === "purchase")}>Received (+ add)</button>
        <button onClick={() => setMode("adjust")} className={tab(mode === "adjust")}>Set counted qty</button>
      </div>
      <input className="input" inputMode="numeric" autoFocus
        placeholder={mode === "purchase" ? "How many arrived?" : "How many on the shelf?"}
        value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} />
      <input className="input" placeholder="Note (supplier, reason…)" value={note} onChange={(e) => setNote(e.target.value)} />
      {err && <p className="text-sm text-red-700">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-secondary flex-1" onClick={onClose}>Cancel</button>
        <button className="btn-primary flex-1" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save stock"}</button>
      </div>
    </div>
  );
}

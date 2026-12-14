"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel } from "@/lib/format";
import { normalizeText } from "@/lib/text/normalize";

/** Owner: change only the stock quantity of many items, then save them all at once. */

type Row = {
  id: number; brand: string; description: string; vehicle_models: string[]; part_number: string | null;
  qty: number; min_qty: number; search_text: string;
};
type Filter = "all" | "low" | "out" | "changed";
const PAGE = 300;

async function fetchRows(): Promise<Row[]> {
  const { data } = await supabaseBrowser()
    .from("items")
    .select("id, brand, description, vehicle_models, part_number, qty, min_qty, search_text")
    .eq("active", true)
    .order("brand")
    .order("description")
    .limit(5000);
  return (data ?? []).map((r) => ({ ...r, id: Number(r.id) })) as Row[];
}

export default function EditQuantitiesPage() {
  return (
    <OwnerOnly>
      <QuantityEditor />
    </OwnerOnly>
  );
}

function QuantityEditor() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [reload, setReload] = useState(0);
  const [newQty, setNewQty] = useState<Map<number, string>>(new Map()); // item id → typed quantity
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetchRows().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [reload]);

  // Only real changes (typed value differs from current qty) are saved.
  const changes = useMemo(() => {
    const byId = new Map((rows ?? []).map((r) => [r.id, r]));
    const list: { item_id: number; set_qty: number }[] = [];
    for (const [id, v] of newQty) {
      const r = byId.get(id);
      if (r && v !== "" && Number(v) !== r.qty) list.push({ item_id: id, set_qty: Number(v) });
    }
    return list;
  }, [newQty, rows]);
  const changedIds = new Set(changes.map((c) => c.item_id));

  useEffect(() => {
    if (changes.length === 0) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [changes.length]);

  function setQty(id: number, value: string) {
    setMsg(null);
    setNewQty((prev) => {
      const next = new Map(prev);
      if (value === "") next.delete(id);
      else next.set(id, value);
      return next;
    });
  }

  function step(r: Row, delta: number) {
    const current = newQty.has(r.id) ? Number(newQty.get(r.id)) : r.qty;
    setQty(r.id, String(Math.max(0, current + delta)));
  }

  async function save() {
    if (changes.length === 0) return;
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabaseBrowser().rpc("bulk_update_stock", {
      p_changes: changes,
      p_note: "quantity edit",
    });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setNewQty(new Map());
    setMsg({ ok: true, text: `Saved quantities for ${data} item(s).` });
    setReload((n) => n + 1);
  }

  const terms = normalizeText(q).split(" ").filter(Boolean);
  const visible = (rows ?? []).filter((r) => {
    if (filter === "out" && r.qty > 0) return false;
    if (filter === "low" && !(r.qty > 0 && r.qty < r.min_qty)) return false;
    if (filter === "changed" && !changedIds.has(r.id)) return false;
    return terms.every((t) => r.search_text.includes(t));
  });

  const tab = (on: boolean) =>
    `min-h-11 rounded-xl border text-sm font-semibold ${on ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white"}`;

  return (
    <div className="pb-40">
      <div className="flex items-center justify-between px-4 pt-5 pb-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Edit quantities</h1>
        <Link href="/inventory" className="text-sm text-slate-500 underline">Done</Link>
      </div>

      <div className="space-y-3 px-4">
        <p className="text-xs text-slate-500">
          Type the correct quantity (or use − / +) for every item you want to change, then tap <b>Save all</b>.
        </p>
        <input className="input" placeholder="Search company, part, model…" value={q}
          onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
        <div className="grid grid-cols-4 gap-2">
          {([["all", `All (${rows?.length ?? 0})`], ["low", "Low"], ["out", "Out"], ["changed", `Changed (${changes.length})`]] as [Filter, string][]).map(([f, label]) => (
            <button key={f} className={tab(filter === f)} onClick={() => { setFilter(f); setLimit(PAGE); }}>{label}</button>
          ))}
        </div>

        {!rows ? (
          <p className="py-6 text-center text-slate-500">Loading…</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {visible.slice(0, limit).map((r) => {
              const changed = changedIds.has(r.id);
              return (
                <li key={r.id} className={`flex items-center gap-2 px-3 py-2 ${changed ? "bg-amber-50" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{itemLabel(r)}</p>
                    <p className="text-xs text-slate-500">
                      now <b className={r.qty <= 0 ? "text-red-600" : r.qty < r.min_qty ? "text-amber-700" : ""}>{r.qty}</b>
                      {changed && <> → <b className="text-emerald-700">{newQty.get(r.id)}</b></>}
                    </p>
                  </div>
                  <button className="stepper !h-11 !w-11 shrink-0" aria-label="Less" onClick={() => step(r, -1)}>−</button>
                  <input
                    className="input !min-h-11 w-16 shrink-0 !px-1 text-center font-semibold"
                    inputMode="numeric"
                    enterKeyHint="next"
                    aria-label={`Quantity for ${r.brand} ${r.description}`}
                    placeholder={String(r.qty)}
                    value={newQty.get(r.id) ?? ""}
                    onChange={(e) => setQty(r.id, e.target.value.replace(/\D/g, ""))}
                  />
                  <button className="stepper !h-11 !w-11 shrink-0" aria-label="More" onClick={() => step(r, 1)}>+</button>
                </li>
              );
            })}
            {visible.length === 0 && <li className="p-4 text-center text-sm text-slate-500">No items.</li>}
            {visible.length > limit && (
              <li className="p-3">
                <button className="btn-secondary w-full" onClick={() => setLimit((n) => n + PAGE)}>
                  Show more ({visible.length - limit} left)
                </button>
              </li>
            )}
          </ul>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] lg:bottom-0 lg:left-60 z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <div className="mx-auto max-w-xl space-y-2">
          {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
          <div className="flex items-center gap-2">
            <p className="flex-1 text-sm"><b>{changes.length}</b> quantity change(s)</p>
            <button className="btn-secondary !min-h-11" disabled={busy || newQty.size === 0}
              onClick={() => window.confirm("Discard all unsaved quantity changes?") && setNewQty(new Map())}>
              Discard
            </button>
            <button className="btn-primary !min-h-11" disabled={busy || changes.length === 0} onClick={save}>
              {busy ? "Saving…" : "Save all"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

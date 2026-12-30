"use client";
import { useStockRows } from "@/lib/inventory/useStockRows";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel } from "@/lib/format";
import { normalizeText } from "@/lib/text/normalize";
import { buildChanges, type BulkEdit } from "@/lib/inventory/bulk";
import { ItemForm } from "@/components/ItemForm";
import { StockItemAction } from "@/components/StockItemAction";

type Mode = "count" | "add";
type Filter = "all" | "low" | "out" | "edited";
const PAGE = 300; // rows rendered at a time (tap "Show more" for the rest)

export default function BulkStockPage() {
  return (
    <OwnerOnly>
      <BulkEditor />
    </OwnerOnly>
  );
}

function BulkEditor() {
  const [reload, setReload] = useState(0);
  const [mode, setMode] = useState<Mode>("count");
  const [showExtra, setShowExtra] = useState(false);
  const [edits, setEdits] = useState<Map<number, BulkEdit>>(new Map());
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [focusedRow, setFocusedRow] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [detailsFor, setDetailsFor] = useState<number | null>(null);

  const { rows, failed, removeRow } = useStockRows(reload);

  const byId = useMemo(() => new Map((rows ?? []).map((r) => [r.id, r])), [rows]);
  const changes = useMemo(() => buildChanges(edits, byId), [edits, byId]);

  // Warn before leaving the page with unsaved edits.
  useEffect(() => {
    if (edits.size === 0) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [edits.size]);

  function setEdit(id: number, patch: BulkEdit) {
    setMsg(null);
    setEdits((prev) => {
      const next = new Map(prev);
      const merged: BulkEdit = { ...(next.get(id) ?? {}), ...patch };
      for (const k of Object.keys(merged) as (keyof BulkEdit)[]) if (merged[k] === "" || merged[k] == null) delete merged[k];
      if (Object.keys(merged).length === 0) next.delete(id);
      else next.set(id, merged);
      return next;
    });
  }

  async function save() {
    if (changes.errors.length) return setMsg({ ok: false, text: changes.errors[0] });
    if (changes.list.length === 0) return;
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabaseBrowser().rpc("bulk_update_stock", {
      p_changes: changes.list,
      p_note: note.trim() || null,
    });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setEdits(new Map());
    setNote("");
    setMsg({ ok: true, text: `Saved ${data} item(s).` });
    setReload((n) => n + 1);
  }

  const terms = normalizeText(q).split(" ").filter(Boolean);
  const visible = (rows ?? []).filter((r) => {
    if (filter === "out" && r.qty > 0) return false;
    if (filter === "low" && !(r.qty > 0 && r.qty < r.min_qty)) return false;
    // Clearing the last digit before entering 0 must not unmount the input.
    if (filter === "edited" && focusedRow !== r.id && !edits.has(r.id)) return false;
    return terms.every((t) => r.search_text.includes(t));
  });

  const tab = (active: boolean) =>
    `min-h-11 rounded-xl border text-sm font-semibold ${active ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white"}`;

  return (
    <div className="pb-44">
      <div className="flex items-center justify-between px-4 pt-5 pb-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Count &amp; Receive Stock</h1>
        <Link href="/inventory" className="text-sm text-slate-500 underline">Done</Link>
      </div>

      <div className="space-y-3 px-4">
        <div className="grid grid-cols-2 gap-2">
          <button className={tab(mode === "count")} onClick={() => setMode("count")}>Set counted qty</button>
          <button className={tab(mode === "add")} onClick={() => setMode("add")}>Add received qty</button>
        </div>
        <p className="text-xs text-slate-500">
          {mode === "count"
            ? "Enter the shelf count or use − and +. Blank quantities stay unchanged."
            : "Enter the quantities to add to current stock."}
        </p>

        <input className="input" placeholder="Search company, part, model…" value={q}
          onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
        <div className="grid grid-cols-4 gap-2">
          {([["all", `All (${rows?.length ?? 0})`], ["low", "Low"], ["out", "Out"], ["edited", `Edited (${edits.size})`]] as [Filter, string][]).map(([f, label]) => (
            <button key={f} className={tab(filter === f)} onClick={() => { setFilter(f); setLimit(PAGE); }}>{label}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={showExtra} onChange={(e) => setShowExtra(e.target.checked)} />
          Also edit reorder level (min qty) and price
        </label>

        {failed ? (
          <p role="alert">Could not load stock. <button className="underline" onClick={() => setReload(n => n + 1)}>Retry</button></p>
        ) : !rows ? (
          <p className="py-6 text-center text-slate-500">Loading…</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {visible.slice(0, limit).map((r) => {
              const e = edits.get(r.id) ?? {};
              const value = mode === "count" ? e.count ?? "" : e.add ?? "";
              const current = value === "" ? r.qty : Number(value);
              const step = (delta: number) => setEdit(r.id, { count: String(Math.max(0, current + delta)) });
              const after = e.count != null ? Number(e.count) : e.add != null ? r.qty + Number(e.add) : null;
              return (
                <li key={r.id} onFocus={() => setFocusedRow(r.id)}
                  onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusedRow(null); }}
                  className={`px-3 py-2 ${edits.has(r.id) ? "bg-amber-50" : ""}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1 max-sm:basis-full">
                      <p className="truncate text-sm font-medium">{itemLabel(r)}</p>
                      <p className="text-xs text-slate-500">
                        {r.part_number ? `${r.part_number} · ` : ""}now <b className={r.qty <= 0 ? "text-red-600" : ""}>{r.qty}</b>
                        {after != null && <> → <b className="text-emerald-700">{after}</b></>}
                        {mode === "count" && e.add && <span className="text-amber-700"> · +{e.add} received</span>}
                        {mode === "add" && e.count && <span className="text-amber-700"> · counted {e.count}</span>}
                      </p>
                    </div>
                    {mode === "count" && <button className="stepper !size-11 shrink-0"
                      aria-label={`Decrease count for ${itemLabel(r)}`} disabled={busy || !Number.isInteger(current) || current <= 0}
                      onClick={() => step(-1)}>−</button>}
                    <input
                      className="input !min-h-11 !w-20 max-[360px]:!w-14 shrink-0 !px-2 text-center"
                      inputMode="numeric"
                      enterKeyHint="next"
                      placeholder={mode === "count" ? String(r.qty) : "+0"}
                      aria-label={`${mode === "count" ? "Counted" : "Received"} quantity for ${r.brand} ${r.description}`}
                      value={value}
                      onChange={(ev) => setEdit(r.id, mode === "count"
                        ? { count: ev.target.value }
                        : { add: ev.target.value })}
                    />
                    {mode === "count" && <button className="stepper !size-11 shrink-0"
                      aria-label={`Increase count for ${itemLabel(r)}`} disabled={busy || !Number.isInteger(current) || current >= 2_147_483_647}
                      onClick={() => step(1)}>+</button>}
                    <div className="ml-auto flex shrink-0 gap-2">
                      <button className="size-11 rounded-xl border border-slate-300 text-lg active:bg-slate-100"
                        aria-label={`Edit all details of ${r.brand} ${r.description}`} title="Edit all details"
                        disabled={busy} onClick={() => setDetailsFor(r.id)}>✎</button>
                      <StockItemAction item={r} iconOnly disabled={busy} setBusy={setBusy}
                        onError={text => setMsg({ ok: false, text })}
                        onSaved={() => {
                          removeRow(r.id);
                          setEdits(prev => {
                            const next = new Map(prev);
                            next.delete(r.id);
                            return next;
                          });
                          setMsg({ ok: true, text: `${itemLabel(r)} permanently deleted.` });
                        }} />
                    </div>
                  </div>
                  {showExtra && (
                    <div className="mt-2 flex gap-3 text-xs text-slate-600">
                      <label className="flex items-center gap-1">Min
                        <input className="input !min-h-9 w-16 !px-2" inputMode="numeric" placeholder={String(r.min_qty)}
                          value={e.min ?? ""} onChange={(ev) => setEdit(r.id, { min: ev.target.value })} />
                      </label>
                      <label className="flex items-center gap-1">Price ₹
                        <input className="input !min-h-9 w-24 !px-2" inputMode="decimal" placeholder={String(r.mrp)}
                          value={e.price ?? ""} onChange={(ev) => setEdit(r.id, { price: ev.target.value })} />
                      </label>
                    </div>
                  )}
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

      {detailsFor != null && (
        <div className="fixed inset-0 z-30 flex items-end bg-black/40 lg:items-center lg:justify-center" onClick={() => setDetailsFor(null)}>
          <div className="max-h-[92dvh] w-full space-y-3 overflow-y-auto rounded-t-3xl bg-white lg:max-w-2xl lg:rounded-3xl p-5 pb-8" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-semibold">Edit all details</h2>
            <ItemForm itemId={detailsFor} onCancel={() => setDetailsFor(null)}
              onSaved={() => { setDetailsFor(null); setMsg({ ok: true, text: "Item details saved." }); setReload((n) => n + 1); }} />
          </div>
        </div>
      )}

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 lg:left-(--sidebar-width) z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <div className="mx-auto max-w-xl space-y-2">
          {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
          {changes.list.length > 0 && (
            <input className="input !min-h-10" placeholder="Note (optional, e.g. supplier invoice no.)" value={note} onChange={(e) => setNote(e.target.value)} />
          )}
          <div className="flex items-center gap-2">
            <p className="flex-1 text-sm">
              <b>{changes.list.length}</b> item(s) to save
              {changes.errors.length > 0 && <span className="block text-xs text-red-700">{changes.errors[0]}</span>}
            </p>
            <button className="btn-secondary !min-h-11" disabled={busy || edits.size === 0}
              onClick={() => window.confirm("Discard all unsaved changes?") && setEdits(new Map())}>
              Discard
            </button>
            <button className="btn-primary !min-h-11" disabled={busy || changes.list.length === 0} onClick={save}>
              {busy ? "Saving…" : "Save all"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

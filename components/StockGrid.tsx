"use client";
import { partNumberIssues } from "@/lib/inventory/partNumbers";
import { allItems } from "@/lib/inventory/pages";
// Laptop: the whole stock database as a spreadsheet, edited in place like Excel.
// Nothing is written to the database while editing: changed cells turn yellow, and Save (or Ctrl+S) applies
// every change at once. Ctrl+Z / Ctrl+Y undo and redo cell edits. Same validation + database function as the
// Excel upload; quantity changes are logged in stock history.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { loadAllItems } from "@/lib/inventory/ownerItems";
import { normalizeText } from "@/lib/text/normalize";
import { STOCK_COLUMNS, parseSheet, planStockFileUpdate, plansToOps, stockFileRows, type ItemRecord } from "@/lib/inventory/excel";
import { Icon } from "./Icon";
import { StockItemAction } from "./StockItemAction";

type Cell = string | number | null;
type GridRow = { key: string; id: number | null; base: Cell[] }; // base = saved values (as in the stock file)
type Filter = "missing" | "repeated" | "all" | "low" | "out" | "changed";
/** One undoable step: a cell's text changed, or a new row was added. */
type Step =
  | { kind: "cell"; rowKey: string; col: number; before: string; after: string }
  | { kind: "addRow"; row: GridRow };

const ALL_COLS = STOCK_COLUMNS.map((c, i) => ({ ...c, index: i })).filter((c) => c.key !== "id");
const OWNER_ONLY = new Set(["cost_price", "discount_pct"]); // hidden from staff
const IDX = Object.fromEntries(STOCK_COLUMNS.map((c, i) => [c.key, i])) as Record<string, number>;
const TITLE: Record<string, string> = { description: "Part Name", vehicle_models: "Bike Models" };
const WIDTH: Record<string, string> = {
  brand: "w-28", part_number: "w-36", vehicle_models: "w-36", description: "min-w-60", category: "w-24",
  qty: "w-16", min_qty: "w-14", mrp: "w-24", cost_price: "w-20", discount_pct: "w-16",
  rack_location: "w-20", keywords: "w-40",
};
const NUMERIC = new Set(["qty", "min_qty", "mrp", "cost_price", "discount_pct"]);
const PAGE = 200;
const toText = (v: Cell) => (v == null ? "" : String(v));

export function StockGrid({ editable }: { editable: boolean }) {
  const COLS = editable ? ALL_COLS : ALL_COLS.filter((c) => !OWNER_ONLY.has(c.key));
  const [items, setItems] = useState<ItemRecord[] | null>(null);
  const [rows, setRows] = useState<GridRow[]>([]);
  const [edits, setEdits] = useState<Map<string, Map<number, string>>>(new Map()); // row → column → text
  const [undoStack, setUndoStack] = useState<Step[]>([]);
  const [redoStack, setRedoStack] = useState<Step[]>([]);
  const [rowErrors, setRowErrors] = useState<Map<string, string>>(new Map());
  const [reload, setReload] = useState(0);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Value of the focused cell when focus arrived, so one visit to a cell = one undo step.
  const focusStart = useRef<{ rowKey: string; col: number; value: string } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = editable ? loadAllItems() : loadStaffItems();
    load.then((list) => {
      if (!alive) return;
      const body = stockFileRows(list).slice(1);
      setItems(list);
      setRows(list.map((it, i) => ({ key: `i${it.id}`, id: it.id, base: body[i] })));
      setEdits(new Map());
      setUndoStack([]);
      setRedoStack([]);
      setRowErrors(new Map());
    }).catch((e) => alive && setLoadErr(e instanceof Error ? e.message : "Could not load stock"));
    return () => {
      alive = false;
    };
  }, [reload, editable]);

  const valueOf = useCallback((r: GridRow, i: number) => edits.get(r.key)?.get(i) ?? toText(r.base[i]), [edits]);
  const isChanged = (r: GridRow, i: number) => valueOf(r, i) !== toText(r.base[i]);
  const rowChanged = useCallback(
    (r: GridRow) => r.id === null || (edits.has(r.key) && ALL_COLS.some((c) => valueOf(r, c.index) !== toText(r.base[c.index]))),
    [edits, valueOf],
  );
  const unsaved = useMemo(() => rows.filter(rowChanged).length, [rows, rowChanged]);

  // Warn before leaving the page with unsaved changes.
  useEffect(() => {
    if (unsaved === 0) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [unsaved]);

  /** Write a cell's text into the (unsaved) edit layer. */
  function writeCell(rowKey: string, col: number, text: string) {
    setEdits((prev) => {
      const next = new Map(prev);
      const m = new Map(next.get(rowKey) ?? []);
      m.set(col, text);
      next.set(rowKey, m);
      return next;
    });
    setRowErrors((prev) => { if (!prev.has(rowKey)) return prev; const n = new Map(prev); n.delete(rowKey); return n; });
    setMsg(null);
  }

  /** The focused cell's edit in progress (since focus arrived), as an undo step — or null if unchanged. */
  function pendingVisit(): Step | null {
    const f = focusStart.current;
    if (!f) return null;
    const r = rows.find((x) => x.key === f.rowKey);
    if (!r) return null;
    const now = valueOf(r, f.col);
    if (now === f.value) return null;
    focusStart.current = { ...f, value: now };
    return { kind: "cell", rowKey: f.rowKey, col: f.col, before: f.value, after: now };
  }

  /** Close the focused cell's visit: if its value changed, record one undo step (and clear redo). */
  function recordVisit() {
    const step = pendingVisit();
    if (!step) return;
    setUndoStack((s) => [...s, step]);
    setRedoStack([]);
  }

  function applyStep(step: Step, direction: "undo" | "redo") {
    if (step.kind === "cell") {
      const text = direction === "undo" ? step.before : step.after;
      writeCell(step.rowKey, step.col, text);
      const f = focusStart.current;
      if (f && f.rowKey === step.rowKey && f.col === step.col) focusStart.current = { ...f, value: text };
      focusCell(step.rowKey, step.col);
    } else if (direction === "undo") {
      setRows((rs) => rs.filter((r) => r.key !== step.row.key));
    } else {
      setRows((rs) => [step.row, ...rs]);
    }
  }

  function undo() {
    // Typing still in the focused cell is undone first.
    const step = pendingVisit() ?? undoStack[undoStack.length - 1];
    if (!step) return;
    if (step === undoStack[undoStack.length - 1]) setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, step]);
    applyStep(step, "undo");
  }

  function redo() {
    const pending = pendingVisit();
    if (pending) {
      // A fresh edit replaces the redo history (like Excel).
      setUndoStack((s) => [...s, pending]);
      setRedoStack([]);
      return;
    }
    const step = redoStack[redoStack.length - 1];
    if (!step) return;
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, step]);
    applyStep(step, "redo");
  }

  function addRow() {
    const key = `n${Date.now()}`;
    const base: Cell[] = STOCK_COLUMNS.map((c) => (c.key === "vehicle_models" ? "ALL" : c.key === "qty" ? 0 : null));
    const row = { key, id: null, base };
    setRows((rs) => [row, ...rs]);
    setUndoStack((s) => [...s, { kind: "addRow", row }]);
    setRedoStack([]);
    setFilter("all");
    setQ("");
    window.setTimeout(() => focusCell(key, IDX.brand), 30);
  }

  function discard() {
    if (unsaved && !window.confirm(`Discard ${unsaved} unsaved change(s)?`)) return;
    setRows((rs) => rs.filter((r) => r.id !== null));
    setEdits(new Map());
    setUndoStack([]);
    setRedoStack([]);
    setRowErrors(new Map());
    setMsg(null);
  }

  /** Save every changed row in one go. If any row is invalid, nothing is saved and those rows turn red. */
  async function save() {
    recordVisit();
    if (!items || busy) return;
    const changed = rows.filter(rowChanged);
    if (changed.length === 0) return setMsg({ ok: false, text: "No changes to save." });

    const header = STOCK_COLUMNS.map((c) => c.title);
    const sheet: Cell[][] = [header, ...changed.map((r) => STOCK_COLUMNS.map((c, i) =>
      c.key === "id" ? r.id : valueOf(r, i) === "" ? null : valueOf(r, i)))];
    const { records, errors: parseErrors } = parseSheet(sheet);
    const { plans, errors } = planStockFileUpdate(records, items);
    const problems = new Map<string, string>();
    for (const e of [...parseErrors, ...errors]) {
      const r = changed[e.rowNo - 2];
      if (r && !problems.has(r.key)) problems.set(r.key, e.message);
    }
    // Blank new rows (added but never filled in) are ignored rather than blocking the save.
    for (const r of changed) {
      if (r.id === null && COLS.every((c) => c.key === "vehicle_models" || c.key === "qty" || valueOf(r, c.index) === toText(r.base[c.index]))) {
        problems.delete(r.key);
      }
    }
    if (problems.size > 0) {
      setRowErrors(problems);
      setFilter("changed");
      return setMsg({ ok: false, text: `${problems.size} row(s) need fixing (shown in red). Nothing was saved.` });
    }
    if (plans.length === 0) {
      discard();
      return;
    }

    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("apply_item_changes", { p_ops: plansToOps(plans), p_note: "stock table edit" });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: `Not saved: ${error.message}` });
    const r = data as { created: number; updated: number };
    setMsg({ ok: true, text: `Saved — ${r.updated} part(s) updated${r.created ? `, ${r.created} new part(s) added` : ""}.` });
    setReload((n) => n + 1); // fresh data (and IDs for new parts); clears the undo history
  }

  // Keyboard shortcuts while the table has focus: Ctrl+Z undo, Ctrl+Y / Ctrl+Shift+Z redo, Ctrl+S save.
  function onTableKey(e: React.KeyboardEvent) {
    if (!editable || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redo(); }
    else if (k === "s") { e.preventDefault(); save(); }
  }

  const issues = useMemo(() => partNumberIssues(items ?? []), [items]);
  const byId = useMemo(() => new Map(items?.map(item => [item.id, item])), [items]);
  const searchText = useMemo(() => new Map(rows.map(r => [r.key,
    `${r.id ?? ""} ${normalizeText(ALL_COLS.map(c => toText(r.base[c.index])).join(" "))}`
  ])), [rows]);
  const matches = useMemo(() => {
    const terms = normalizeText(q).split(" ").filter(Boolean);
    return rows.filter((r) => {
      if (r.id === null) return true;
      const qty = Number(toText(r.base[IDX.qty])) || 0;
      const min = Number(toText(r.base[IDX.min_qty])) || 0;
      if ((filter === "missing" || filter === "repeated") && !issues[filter].has(r.id)) return false;
      if (filter === "out" && qty > 0) return false;
      if (filter === "low" && !(qty > 0 && qty < min)) return false;
      return terms.every(t => searchText.get(r.key)!.includes(t));
    });
  }, [rows, filter, q, issues, searchText]);
  const visible = filter === "changed" ? matches.filter(r => focusedRow === r.key || rowChanged(r)) : matches;
  const shown = visible.slice(0, limit);

  /** Arrow keys move between cells. Leave modified horizontal arrows available for text selection. */
  function onCellKey(e: React.KeyboardEvent<HTMLInputElement>, r: GridRow, colIndex: number) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      const f = focusStart.current;
      if (f && f.rowKey === r.key && f.col === colIndex) writeCell(r.key, colIndex, f.value);
      return;
    }
    const at = shown.findIndex((x) => x.key === r.key);
    const ci = COLS.findIndex((c) => c.index === colIndex);
    let toRow = at;
    let toCol = ci;
    if (e.key === "Enter" || e.key === "ArrowDown") toRow = at + 1;
    else if (e.key === "ArrowUp") toRow = at - 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      // At the grid edge, keep the current cell selected without changing a dropdown value.
      e.preventDefault();
      toCol += e.key === "ArrowLeft" ? -1 : 1;
    } else if (e.key === "Tab") toCol = e.shiftKey ? ci - 1 : ci + 1;
    else return;
    if (toRow < 0 || toRow >= shown.length || toCol < 0 || toCol >= COLS.length) return;
    e.preventDefault();
    focusCell(shown[toRow].key, COLS[toCol].index);
  }

  const tab = (on: boolean) => `h-9 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold @min-[60rem]:px-3 ${on ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`;
  const tool = "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium shadow-sm enabled:hover:bg-slate-50 disabled:opacity-40";

  if (!items) return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">{loadErr ?? "Loading stock…"}</p>;

  return (
    <fieldset disabled={busy} className="@container min-w-0 space-y-2" onKeyDown={onTableKey}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-[1_1_12rem]">
          <Icon name="search" size={16} className="pointer-events-none absolute top-2.5 left-3 text-slate-500" />
          <input type="search" aria-label="Search stock" className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-2 pl-9 text-sm shadow-sm outline-none focus:border-emerald-600"
            placeholder="Search stock or ID…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
        </label>
        <div role="group" aria-label="Stock filters" className="flex flex-wrap gap-1.5">
          {([["all", `All (${items.length})`], ["low", "Low"], ["out", "Out"], ...(editable ? [
            ["missing", `No part no. (${issues.missing.size})`], ["repeated", `Shared no. (${issues.repeated.size})`],
            ["changed", `Changed (${unsaved})`],
          ] : [])] as [Filter, string][]).map(([f, label]) => (
            <button key={f} aria-pressed={filter === f} className={tab(filter === f)}
              onClick={() => { setFilter(f); setLimit(PAGE); }}>{label}</button>
          ))}
        </div>
      </div>

      {editable && (
        <div className="rounded-xl border border-slate-200 bg-white px-2 py-2 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button className={tool} onClick={undo} disabled={!undoStack.length} title="Undo (Ctrl+Z)">
                <Icon name="undo" size={16} /> Undo
              </button>
              <button className={tool} onClick={redo} disabled={!redoStack.length} title="Redo (Ctrl+Y)">
                <Icon name="redo" size={16} /> Redo
              </button>
              <button className={tool + " border-emerald-200 text-emerald-800"} onClick={addRow}>
                <Icon name="plus" size={16} /> Add row
              </button>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <button className={tool + " text-red-700"} onClick={discard} disabled={!unsaved || busy}>Discard</button>
              <button className="inline-flex h-9 min-w-24 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-sm font-semibold whitespace-nowrap text-white shadow-sm hover:bg-emerald-800 disabled:opacity-40"
                onClick={save} disabled={!unsaved || busy} title="Save changes (Ctrl+S)">
                <Icon name="save" size={16} /> {busy ? "Saving…" : `Save${unsaved ? ` (${unsaved})` : ""}`}
              </button>
            </div>
          </div>
          <div role="group" aria-label="Keyboard shortcuts" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-200 px-1 pt-2 text-xs text-slate-600">
            {[["← ↑ ↓ →", "Move"], ["Enter", "Down"], ["Tab", "Right"], ["Shift+Tab", "Left"], ["Esc", "Cancel cell"],
              ["Ctrl+Z", "Undo"], ["Ctrl+Y", "Redo"], ["Ctrl+S", "Save"]].map(([key, action]) =>
              <span key={key} className="whitespace-nowrap"><kbd className="kbd">{key}</kbd> {action}</span>)}
          </div>
          {unsaved > 0 && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
            {unsaved} unsaved {unsaved === 1 ? "row" : "rows"}. Click Save to apply changes.
          </p>}
          {msg && <p role="status" className={"mt-2 px-1 text-sm font-medium " + (msg.ok ? "text-emerald-700" : "text-red-700")}>{msg.text}</p>}
        </div>
      )}

      <div className="max-h-[calc(100dvh-17rem)] overflow-auto rounded-lg border border-slate-300 bg-white">
        <table className="w-max min-w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="w-16 border-r border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-right text-xs text-slate-600" title="Item ID (set by the system)">ID</th>
              {editable && <th className="border-r border-b border-slate-300 bg-slate-100 text-xs text-slate-600">Action</th>}
              {COLS.map((c) => (
                <th key={c.key} className={`border-r border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-xs whitespace-nowrap text-slate-600 ${NUMERIC.has(c.key) ? "text-right" : "text-left"}`}>
                  {TITLE[c.key] ?? c.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const err = rowErrors.get(r.key);
              const item = r.id === null ? null : byId.get(r.id);
              const qty = Number(toText(r.base[IDX.qty])) || 0;
              const min = Number(toText(r.base[IDX.min_qty])) || 0;
              return (
                <tr key={r.key} onFocus={() => setFocusedRow(r.key)}
                  onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusedRow(null); }}
                  className={err ? "bg-red-50" : r.id === null ? "bg-sky-50" : ""} title={err}>
                  <td className="border-r border-b border-slate-200 bg-slate-50 px-2 text-right text-xs whitespace-nowrap text-slate-500 tabular-nums">
                    {err && <span className="mr-1 font-bold text-red-600" title={err}>!</span>}
                    {r.id ?? <span className="font-semibold text-sky-600">new</span>}
                  </td>
                  {editable && <td className="border-r border-b border-slate-200 text-center"
                    title={unsaved ? "Save or discard edits first" : undefined}>
                    {item && <StockItemAction item={item} compact disabled={busy || unsaved > 0} setBusy={setBusy}
                      onError={text => setMsg({ ok: false, text })}
                      onSaved={() => {
                        discard();
                        setItems(items.filter(i => i.id !== item.id));
                        setRows(rows.filter(row => row.id !== item.id));
                        setMsg({ ok: true, text: "Item permanently deleted." });
                      }} />}
                  </td>}
                  {COLS.map((c) => {
                    const v = valueOf(r, c.index);
                    const changed = isChanged(r, c.index);
                    const qtyTone = c.key === "qty" && !changed ? (qty <= 0 ? "text-red-600 font-semibold" : qty < min ? "text-amber-700 font-semibold" : "") : "";
                    const common = {
                      "data-row": r.key, "data-col": c.index,
                      onFocus: () => { recordVisit(); focusStart.current = { rowKey: r.key, col: c.index, value: v }; },
                      onBlur: () => recordVisit(),
                    };
                    return (
                      <td key={c.key} className={`border-r border-b border-slate-200 p-0 ${WIDTH[c.key] ?? ""} ${changed ? "bg-amber-100" : ""}`}>
                        {!editable ? (
                          <span className={`block truncate px-2 py-1 ${NUMERIC.has(c.key) ? "text-right" : ""} ${qtyTone}`}>{v}</span>
                        ) : (
                          <input {...common}
                            className={`h-7 w-full cursor-cell bg-transparent px-2 outline-none focus:cursor-text focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500 ${NUMERIC.has(c.key) ? "text-right" : ""} ${c.key === "part_number" ? "font-mono text-xs" : ""} ${qtyTone}`}
                            inputMode={NUMERIC.has(c.key) ? "decimal" : undefined}
                            value={v}
                            onFocusCapture={(e) => e.currentTarget.select()}
                            onChange={(e) => writeCell(r.key, c.index, e.target.value)}
                            onKeyDown={(e) => onCellKey(e, r, c.index)} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {visible.length === 0 && <p className="p-4 text-center text-sm text-slate-500">No items.</p>}
      </div>
      {rowErrors.size > 0 && (
        <ul className="space-y-0.5 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {[...rowErrors.entries()].map(([k, m]) => {
            const r = rows.find((x) => x.key === k);
            return <li key={k}><b>{r ? (`${valueOf(r, IDX.brand)} ${valueOf(r, IDX.description)}`.trim() || "New row") : "Row"}:</b> {m}</li>;
          })}
        </ul>
      )}
      {visible.length > limit && (
        <button className="w-full rounded-lg border border-slate-300 py-2 text-sm" onClick={() => setLimit((n) => n + PAGE)}>
          Show more ({visible.length - limit} left)
        </button>
      )}
    </fieldset>
  );
}

function focusCell(rowKey: string, colIndex: number) {
  window.setTimeout(() => {
    document.querySelector<HTMLInputElement>(`[data-row="${rowKey}"][data-col="${colIndex}"]`)?.focus();
  }, 0);
}

/** Staff: same table, read-only, without cost / mechanic price (not visible to staff). */
async function loadStaffItems(): Promise<ItemRecord[]> {
  const data = await allItems((after, size) => supabaseBrowser()
    .from("items")
    .select("id, brand, part_number, vehicle_models, description, category, qty, min_qty, mrp, rack_location, keywords")
    .gt("id", after).order("id").limit(size));
  data.sort((a, b) => a.brand.localeCompare(b.brand) || a.description.localeCompare(b.description));
  return (data ?? []).map((r) => ({
    ...r, id: Number(r.id), mrp: Number(r.mrp ?? 0),
    cost_price: null, discount_pct: null, keywords: r.keywords ?? "",
  })) as ItemRecord[];
}

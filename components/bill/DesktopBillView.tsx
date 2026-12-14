"use client";
import { Icon } from "@/components/Icon";
// Laptop / desktop billing screen: estimate-style header, spreadsheet item grid, keyboard-first entry.
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel } from "@/lib/format";
import { normalizeText } from "@/lib/text/normalize";
import { ItemSearch, toItemInfo, type ItemInfo } from "@/components/ItemSearch";
import { loadRecentItems, rememberItem, rememberSearch } from "@/lib/recentItems";
import { GROUP_META, linePricing, patchDisc, patchPrice, patchRate, type BillState, type EditorLine } from "./useBillEditor";
import { CustomerSearchField } from "./CustomerSearchField";

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Focus a cell input of a line by data attribute (qty / rate / disc / net). */
function focusCell(lineKey: string, cell: "qty" | "rate" | "disc" | "net") {
  window.setTimeout(() => {
    const el = document.querySelector<HTMLInputElement>(`[data-line="${lineKey}"][data-cell="${cell}"]`);
    el?.focus();
    el?.select();
  }, 30);
}

function focusEntry() {
  window.setTimeout(() => document.getElementById("bill-item-entry")?.focus(), 30);
}

export function DesktopBillView({ bill }: { bill: BillState }) {
  const {
    sessionId, isOwner, session, lines, items, processing, submitted, payment, setPayment,
    customerId, selectCustomer, clearCustomer, onCustomerNameChange, onCustomerPhoneChange,
    customerName, customerPhone, customerAddress, setCustomerAddress,
    pkgFwd, setPkgFwd, roundOff, setRoundOff, prevOverride, setPrevOverride,
    prevBalance, prevUsed, billNo, setBillNo, suggestedBillNo, billDate, setBillDate, dbOutdated,
    picker, setPicker, busy, error, showTranscript, setShowTranscript, billLines, total, totalQty, grand,
    include, update, pickItem, chooseAlternative, removeLine, cancelBill, retry, submit,
  } = bill;
  const editable = !processing && !submitted;

  // Keyboard shortcuts: F2 = item search, F10 / Ctrl+S = save, Ctrl+Delete = cancel bill.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") { e.preventDefault(); focusEntry(); }
      else if (e.key === "F10" || (e.ctrlKey && e.key.toLowerCase() === "s")) { e.preventDefault(); if (editable) submit(); }
      else if (e.ctrlKey && e.key === "Delete") { e.preventDefault(); cancelBill(); }
      else if (e.key === "Escape" && picker) { setPicker(null); focusEntry(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Start in the item entry box for a manual bill.
  useEffect(() => {
    if (!sessionId) focusEntry();
  }, [sessionId]);

  const field = "h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px] outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100";
  const label = "w-28 shrink-0 text-xs font-medium text-slate-600";
  const cellIn = "h-7 w-full rounded border border-transparent bg-transparent px-1 text-right text-[13px] outline-none hover:border-slate-300 focus:border-emerald-600 focus:bg-white";
  const th = "border-b border-r border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-600 last:border-r-0";
  const td = "border-b border-r border-slate-200 px-1.5 py-0.5 align-middle last:border-r-0";

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col gap-3 p-4 text-[13px]">
      {/* Title bar */}
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">{sessionId ? "Voice bill — review" : "New Bill"}</h1>
        <p className="text-xs text-slate-500">
          <kbd className="kbd">F2</kbd> add item · <kbd className="kbd">Enter</kbd> next · <kbd className="kbd">F10</kbd>/<kbd className="kbd">Ctrl+S</kbd> save · <kbd className="kbd">Ctrl+Del</kbd> cancel
        </p>
      </div>

      {dbOutdated && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-800">
          ⚠ Database update missing: Bill No, Date, Address, Previous balance and Pkg.&amp;Fwd. won&apos;t be saved.
          {isOwner ? " Run supabase/migrations/0010_bill_print_and_balance.sql in the Supabase SQL Editor." : " Please tell the owner."}
        </p>
      )}
      {processing && (
        <p className="flex items-center gap-2 rounded border border-slate-200 bg-white px-3 py-2">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" /> Finding parts in the recording…
        </p>
      )}
      {session?.status === "failed" && (
        <p className="flex items-center gap-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-red-800">
          AI could not process this recording: {session.error}
          <button className="rounded border border-red-300 bg-white px-2 py-1" onClick={retry} disabled={busy || !session.audio_path}>Retry</button>
        </p>
      )}
      {submitted && <p className="rounded border border-slate-200 bg-white px-3 py-2">This recording was already billed.</p>}

      {/* Header: bill (left) and customer (right) */}
      <section className="grid grid-cols-2 gap-6 rounded-lg border border-slate-300 bg-white p-3">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className={label}>Bill No</span>
            <input className={`${field} max-w-48`} inputMode="numeric" value={billNo ?? ""} placeholder={suggestedBillNo}
              onChange={(e) => setBillNo(e.target.value.replace(/\D/g, ""))} />
          </div>
          <div className="flex items-center gap-2">
            <span className={label}>Date</span>
            <input className={`${field} max-w-48`} type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            <span className={label}>Bill Type</span>
            <select className={`${field} max-w-48 uppercase`} value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="credit">Credit</option>
            </select>
          </div>
          {session?.transcript && (
            <div>
              <button className="text-xs text-slate-500 underline" onClick={() => setShowTranscript((v) => !v)}>
                {showTranscript ? "Hide" : "Show"} what was heard
              </button>
              {showTranscript && <p className="mt-1 max-h-24 overflow-y-auto rounded bg-slate-50 p-2 text-xs whitespace-pre-wrap">{session.transcript}</p>}
            </div>
          )}
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className={label}>Customer Name</span>
            <CustomerSearchField
              className={field}
              value={customerName}
              selectedCustomerId={customerId}
              disabled={!editable}
              placeholder={payment === "credit" ? "Search name or phone (required)" : "Search name or phone (optional)"}
              onChangeName={onCustomerNameChange}
              onSelectCustomer={selectCustomer}
              onClearCustomer={clearCustomer}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className={label}>Mobile</span>
            <CustomerSearchField
              className={field}
              inputMode="tel"
              value={customerPhone}
              selectedCustomerId={customerId}
              disabled={!editable}
              placeholder="Search by phone number"
              onChangeName={onCustomerPhoneChange}
              onSelectCustomer={selectCustomer}
            />
          </div>
          <div className="flex items-start gap-2">
            <span className={`${label} pt-1.5`}>Address</span>
            <textarea className={`${field} h-14 resize-none py-1`} value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} />
          </div>
        </div>
      </section>

      {/* Item grid */}
      <section className="min-h-64 flex-1 overflow-auto rounded-lg border border-slate-300 bg-white">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10">
            <tr>
              <th data-billcol className={`${th} w-8 text-center`}>#</th>
              <th data-billcol className={`${th} w-40`}>Part Number</th>
              <th data-billcol className={th}>Part Name</th>
              <th data-billcol className={`${th} w-28`}>Company</th>
              <th data-billcol className={`${th} w-16 text-right`}>Stock</th>
              <th data-billcol className={`${th} w-20 text-right`}>Qty</th>
              <th data-billcol className={`${th} w-24 text-right`}>Rate</th>
              <th data-billcol className={`${th} w-20 text-right`}>Disc %</th>
              <th data-billcol className={`${th} w-24 text-right`}>Net Rate</th>
              <th data-billcol className={`${th} w-28 text-right`}>Amount</th>
              <th className={`${th} w-14`} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <GridRow key={l.key} index={i} line={l} item={l.item_id ? items.get(l.item_id) : undefined} bill={bill}
                td={td} cellIn={cellIn} onRemove={() => { removeLine(l.key); focusEntry(); }} onInclude={() => include(l.key)}
                onAlternative={(a) => chooseAlternative(l, a)} onFind={() => setPicker({ lineKey: l.key })}
                editable={editable} isOwner={isOwner} onChange={(p) => update(l.key, p)} />
            ))}
            {editable && (
              <tr className="bg-emerald-50/40">
                <td className={`${td} text-center text-slate-400`}>▸</td>
                <td className={td} colSpan={10}>
                  <ItemEntry onPick={(it) => {
                    const key = pickItem(it, null);
                    focusCell(key, "qty");
                  }} />
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {lines.length === 0 && (
          <p className="p-6 text-center text-slate-400">Type a part number or part name in the green row and press Enter.</p>
        )}
      </section>

      {/* Bottom: totals, balance details, other details, net amount */}
      <section className="grid grid-cols-[1fr_1.2fr_1.2fr_1fr] gap-3">
        <div className="space-y-1 rounded-lg border border-slate-300 bg-white p-3">
          <p className="text-xs font-semibold text-slate-500 uppercase">Items</p>
          <p className="flex justify-between"><span>Lines</span><b>{billLines.length}</b></p>
          <p className="flex justify-between"><span>Total Qty</span><b>{totalQty}</b></p>
          {!isOwner && <p className="pt-2 text-xs text-slate-500">Prices are set by the owner.</p>}
        </div>

        <div className="space-y-1.5 rounded-lg border border-slate-300 bg-white p-3">
          <p className="text-xs font-semibold text-slate-500 uppercase">Balance Details</p>
          <div className="flex items-center justify-between gap-2">
            <span>Previous Balance
              {isOwner && prevOverride !== null && prevBalance != null && Number(prevOverride) !== prevBalance && (
                <button className="ml-1 text-[11px] text-emerald-700 underline" onClick={() => setPrevOverride(null)}>use {money(prevBalance)}</button>
              )}
            </span>
            {isOwner ? (
              <input className={`${field} w-32 text-right`} inputMode="decimal" placeholder="0"
                value={prevOverride ?? (prevBalance ? String(prevBalance) : "")}
                onChange={(e) => setPrevOverride(e.target.value.replace(/[^\d.-]/g, ""))} />
            ) : <span className="w-32 text-right">{money(prevBalance ?? 0)}</span>}
          </div>
          <div className="flex justify-between"><span>This Bill Amount</span><span className="w-32 text-right">{money(grand)}</span></div>
          <div className="flex justify-between border-t border-slate-200 pt-1 font-bold"><span>Net Amount</span><span className="w-32 text-right">{money(prevUsed + grand)}</span></div>
        </div>

        <div className="space-y-1.5 rounded-lg border border-slate-300 bg-white p-3">
          <p className="text-xs font-semibold text-slate-500 uppercase">Other Details</p>
          <div className="flex justify-between"><span>Gross Amount</span><span className="w-32 text-right">{money(total)}</span></div>
          <div className="flex items-center justify-between gap-2">
            <span>Pkg.&amp;Fwd.</span>
            {isOwner ? (
              <input className={`${field} w-32 text-right`} inputMode="decimal" value={pkgFwd} placeholder="0"
                onChange={(e) => setPkgFwd(e.target.value.replace(/[^\d.]/g, ""))} />
            ) : <span className="w-32 text-right">{money(0)}</span>}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Round Off <span className="text-[11px] text-slate-500">(e.g. -0.23)</span></span>
            <input className={`${field} w-32 text-right`} inputMode="decimal" value={roundOff} placeholder="0.00"
              onChange={(e) => setRoundOff(e.target.value.replace(/[^\d.-]/g, ""))} />
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-lg border-2 border-emerald-700 bg-white p-3">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">This Bill Amount</p>
            <p className="text-right text-3xl font-extrabold">₹ {money(grand)}</p>
          </div>
          {error && <p className="text-xs text-red-700">{error}</p>}
          {editable && (
            <div className="mt-2 flex gap-2">
              <button className="h-10 flex-1 rounded-lg border border-slate-300 bg-white font-medium text-red-700 hover:bg-red-50" onClick={cancelBill} disabled={busy}>
                Cancel
              </button>
              <button className="inline-flex h-10 flex-[2] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 font-semibold whitespace-nowrap text-white hover:bg-emerald-800 disabled:opacity-50"
                onClick={submit} disabled={busy || billLines.length === 0}>
                {busy ? "Saving…" : <><Icon name="save" size={18} /> Save (F10)</>}
              </button>
            </div>
          )}
        </div>
      </section>

      {picker && (
        <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 pt-24" onClick={() => setPicker(null)}>
          <div className="w-full max-w-2xl rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">{picker.lineKey ? "Choose the correct part" : "Add item"}</h2>
              <button className="rounded border border-slate-300 px-3 py-1" onClick={() => setPicker(null)}>Close (Esc)</button>
            </div>
            <ItemSearch autoFocus onPick={(it) => { const key = pickItem(it); focusCell(key, "qty"); }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** One editable grid row. Owner edits Rate / Disc % / Net Rate (linked); staff see them read-only. */
function GridRow({ index, line, item, bill, td, cellIn, editable, isOwner, onChange, onRemove, onInclude, onAlternative, onFind }: {
  index: number; line: EditorLine; item: ItemInfo | undefined; bill: BillState; td: string; cellIn: string;
  editable: boolean; isOwner: boolean;
  onChange: (p: Partial<EditorLine>) => void; onRemove: () => void; onInclude: () => void; onAlternative: (id: number) => void; onFind: () => void;
}) {
  const p = item ? linePricing(line, item) : null;
  const low = !!item && line.checked && item.qty < line.qty;
  const tone = GROUP_META[line.group].row;
  const next = (e: React.KeyboardEvent<HTMLInputElement>, to: "rate" | "disc" | "net" | "entry") => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (to === "entry") focusEntry();
    else focusCell(line.key, to);
  };

  return (
    <tr className={`${tone} ${line.checked ? "" : "opacity-60"} hover:bg-emerald-50/50`}>
      <td className={`${td} text-center text-slate-500`}>{index + 1}</td>
      <td className={`${td} font-mono text-xs`}>{item?.part_number ?? ""}</td>
      <td className={td}>
        {item ? (
          <span className="uppercase">{item.description}{item.vehicle_models.filter((m) => m !== "ALL").length ? ` · ${item.vehicle_models.filter((m) => m !== "ALL").join("/")}` : ""}</span>
        ) : (
          <span className="text-red-700">Not found: “{line.heard_text || line.english_name}”</span>
        )}
        {line.heard_text && item && <span className="ml-2 text-[11px] text-slate-400">heard “{line.heard_text}”</span>}
        {editable && (
          <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
            {line.alternatives.filter((a) => a !== line.item_id).slice(0, 3).map((a) => {
              const alt = bill.items.get(a);
              return alt ? (
                <button key={a} className="rounded border border-slate-300 bg-white px-1.5 text-[11px] hover:bg-slate-50" onClick={() => onAlternative(a)}
                  title="Swap to this part">↔ {itemLabel(alt)}</button>
              ) : null;
            })}
            {(!item || line.group !== "added") && (
              <button className="rounded border border-slate-300 bg-white px-1.5 text-[11px] hover:bg-slate-50" onClick={onFind}>
                {item ? "change" : "find part"}
              </button>
            )}
          </span>
        )}
      </td>
      <td className={`${td} text-xs uppercase`}>{item?.brand ?? ""}</td>
      <td className={`${td} text-right ${item && item.qty <= 0 ? "font-semibold text-red-600" : "text-slate-500"}`}>{item ? item.qty : ""}</td>
      <td className={td}>
        <input className={`${cellIn} font-semibold ${low ? "!text-red-600" : ""}`} inputMode="numeric" disabled={!editable || !item}
          data-line={line.key} data-cell="qty" value={line.qty} title={low ? "Not enough stock" : undefined}
          onChange={(e) => onChange({ qty: Math.max(0, Number(e.target.value.replace(/\D/g, "")) || 0) })}
          onBlur={() => { if (line.qty <= 0) onChange({ qty: 1 }); }}
          onKeyDown={(e) => next(e, isOwner ? "disc" : "entry")} />
      </td>
      {p && item ? (
        <>
          <td className={`${td} text-right`}>
            {isOwner && editable ? (
              <input className={cellIn} inputMode="decimal" data-line={line.key} data-cell="rate" value={p.rate}
                onChange={(e) => onChange(patchRate(line, item, e.target.value))} onKeyDown={(e) => next(e, "disc")} />
            ) : money(p.rate)}
          </td>
          <td className={`${td} text-right`}>
            {isOwner && editable ? (
              <input className={cellIn} inputMode="decimal" data-line={line.key} data-cell="disc" value={p.discText} placeholder="0"
                onChange={(e) => onChange(patchDisc(line, item, e.target.value))} onKeyDown={(e) => next(e, "net")} />
            ) : p.derived ? money(p.derived) : "—"}
          </td>
          <td className={`${td} text-right`}>
            {isOwner && editable ? (
              <input className={cellIn} inputMode="decimal" data-line={line.key} data-cell="net" value={p.price}
                onChange={(e) => onChange(patchPrice(e.target.value))} onKeyDown={(e) => next(e, "entry")} />
            ) : money(p.price)}
          </td>
          <td className={`${td} text-right font-semibold`}>{money(p.amount)}</td>
        </>
      ) : (
        <td className={td} colSpan={4} />
      )}
      <td className={`${td} text-center`}>
        {editable && !line.checked && line.item_id && (
          <button className="mr-1 rounded bg-emerald-700 px-1.5 text-[11px] font-semibold text-white" title="Add to bill" onClick={onInclude}>＋</button>
        )}
        {editable && (
          <button className="text-slate-400 hover:text-red-600" title="Remove line" aria-label="Remove line" onClick={onRemove}>✕</button>
        )}
      </td>
    </tr>
  );
}

/**
 * The green entry row: type a part code or name; ↑/↓ to choose, Enter to add.
 * An exact part-code match is first, so typing the code + Enter adds it straight away.
 */
/** Grid column widths (px) from # to Amount, measured from the header, and how far the grid starts left of the entry box. */
function measureColumns(box: HTMLElement | null): { offset: number; widths: number[] } | null {
  const ths = Array.from(document.querySelectorAll<HTMLElement>("th[data-billcol]"));
  if (!box || ths.length === 0) return null;
  const offset = ths[0].getBoundingClientRect().left - box.getBoundingClientRect().left; // negative: # is left of the box
  return { offset, widths: ths.map((th) => th.getBoundingClientRect().width) };
}

function ItemEntry({ onPick }: { onPick: (item: ItemInfo) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ItemInfo[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<{ label: string; items: ItemInfo[] }>({ label: "", items: [] });
  const [cols, setCols] = useState<{ offset: number; widths: number[] } | null>(null); // dropdown columns = grid columns
  const boxRef = useRef<HTMLDivElement>(null);

  // Keep the dropdown columns lined up with the grid when the window is resized.
  useEffect(() => {
    const onResize = () => setCols(measureColumns(boxRef.current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const query = normalizeText(q);
    if (query.length < 2) return;
    const t = window.setTimeout(async () => {
      const sb = supabaseBrowser();
      const { data } = await sb.rpc("search_items", { q: query, lim: 12 });
      const list = ((data ?? []) as ItemInfo[]).map(toItemInfo);
      // Fill MRP if the search result lacks it (database not yet on migration 0012).
      if (list.length && list.some((x) => x.mrp === undefined || Number.isNaN(x.mrp))) {
        const { data: m } = await sb.from("items").select("id, mrp").in("id", list.map((x) => x.id));
        const mrp = new Map((m ?? []).map((r) => [Number(r.id), Number(r.mrp ?? 0)]));
        for (const it of list) it.mrp = mrp.get(it.id) ?? 0;
      }
      // Exact part-code match first (typed code + Enter adds it).
      const code = q.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      list.sort((a, b) => Number((b.part_number ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === code)
        - Number((a.part_number ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === code));
      setResults(list);
      setActive(0);
      setOpen(true);
      setCols(measureColumns(boxRef.current));
    }, 180);
    return () => window.clearTimeout(t);
  }, [q]);

  // Empty box → recently added parts on this device; typing → search results.
  const shown = !open ? [] : normalizeText(q).length >= 2 ? results : q.trim() === "" ? recent.items : [];

  function choose(it: ItemInfo | undefined) {
    if (!it) return;
    rememberItem(it.id);
    if (q.trim()) rememberSearch(q);
    onPick(it);
    setQ("");
    setResults([]);
    setOpen(false);
  }

  const template = cols ? cols.widths.map((w) => `${w}px`).join(" ") : "2rem 10rem 1fr 7rem 4rem 5rem 6rem 5rem 6rem 7rem";
  const width = cols ? cols.widths.reduce((sum, w) => sum + w, 0) : undefined;
  const cell = "truncate px-1.5";

  return (
    <div className="relative" ref={boxRef}>
      <input id="bill-item-entry" autoComplete="off"
        className="h-8 w-full rounded border border-emerald-400 bg-white px-2 text-[13px] outline-none focus:ring-2 focus:ring-emerald-200"
        placeholder="Type part number or part name…  (↑ ↓ to choose, Enter to add)"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => {
          setOpen(true);
          setActive(0);
          setCols(measureColumns(boxRef.current));
          loadRecentItems().then(setRecent);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); choose(shown[active]); }
          else if (e.key === "Escape") { setOpen(false); setQ(""); }
        }} />
      {shown.length > 0 && (
        <ul className="absolute top-9 left-0 z-30 max-h-80 overflow-y-auto rounded-lg border border-slate-300 bg-white shadow-xl"
          style={{ width: width ?? "100%", left: cols ? cols.offset : 0 }}>
          {q.trim() === "" && <li className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{recent.label}</li>}
          {shown.map((r, i) => {
            const models = r.vehicle_models.filter((m) => m !== "ALL");
            const rate = Number(r.mrp ?? 0);
            const disc = 0; // no discount until the owner types one on the bill line
            return (
              <li key={r.id}>
                <button
                  className={`grid w-full items-center py-1.5 text-left text-[13px] ${i === active ? "bg-emerald-100" : "hover:bg-slate-50"}`}
                  style={{ gridTemplateColumns: template }}
                  onMouseDown={(e) => { e.preventDefault(); choose(r); }}
                  onMouseEnter={() => setActive(i)}>
                  <span className="text-center text-xs text-slate-400">{i + 1}</span>
                  <span className={`${cell} font-mono text-xs`}>{r.part_number ?? ""}</span>
                  <span className={`${cell} uppercase`}>{r.description}{models.length ? ` · ${models.join("/")}` : ""}</span>
                  <span className={`${cell} text-xs uppercase text-slate-500`}>{r.brand}</span>
                  <span className={`${cell} text-right text-xs ${r.qty > 0 ? "text-slate-600" : "font-semibold text-red-600"}`}>{r.qty > 0 ? r.qty : "Out"}</span>
                  <span className={cell} />
                  <span className={`${cell} text-right`}>{money(rate)}</span>
                  <span className={`${cell} text-right text-slate-500`}>{disc ? money(disc) : "—"}</span>
                  <span className={`${cell} text-right font-semibold`}>{money(rate)}</span>
                  <span className={cell} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

"use client";
import { PaymentSummary } from "@/components/bill/PaymentSummary";
import { balanceLabel } from "@/lib/payments";
import { needsMobile } from "@/lib/validation";
import { Icon } from "@/components/Icon";
// Laptop / desktop billing screen: estimate-style header, spreadsheet item grid, keyboard-first entry.
import { useEffect, useRef, useState } from "react";
import { voiceOptionLabel } from "@/lib/format";
import { ItemSearch, useItemSearch, type ItemInfo } from "@/components/ItemSearch";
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
    prevBalance, billNo, setBillNo, suggestedBillNo, billDate, setBillDate, dbOutdated,
    picker, setPicker, busy, error, showTranscript, setShowTranscript, billLines, total, grand,
    include, update, pickItem, chooseAlternative, removeLine, cancelBill, retry, submit,
  } = bill;
  const editable = !processing && !submitted;
  const balance = bill.lookupMessage ? null : bill.balanceAfter;

  // Keyboard shortcuts: F2 = item search, F10 / Ctrl+S = save, Ctrl+Delete = cancel bill.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("#account-menu:popover-open, #tablet-menu:popover-open")) return;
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
    if (!sessionId && !window.matchMedia("(pointer: coarse)").matches) focusEntry();
  }, [sessionId]);

  const field = "min-w-0 h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px] outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100";
  const label = "w-14 shrink-0 text-xs font-medium text-slate-600";
  const cellIn = "h-7 w-full rounded border border-transparent bg-transparent px-0 text-right text-[13px] outline-none hover:border-slate-300 focus:border-emerald-600 focus:bg-white";
  const th = "border-b border-r border-slate-300 bg-slate-100 px-1.5 py-1.5 text-xs font-semibold text-slate-600 last:border-r-0";
  const td = "border-b border-r border-slate-200 px-1.5 py-0.5 align-middle [overflow-wrap:anywhere] last:border-r-0";

  return (
    <div className="bill-grid flex h-[calc(100dvh-3.5rem)] flex-col gap-1 px-3 py-1 text-[13px]">
      {/* Title bar */}
      <div className="flex items-center justify-between">
        <h1 className="text-base leading-5 font-bold">{sessionId ? "Voice bill — review" : "New Bill"}</h1>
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

      <section className="bill-fields grid grid-cols-[1fr_1.4fr_1fr] gap-x-4 rounded-lg border border-slate-300 bg-white px-2 py-1">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={label}>Bill No</span>
            <input className={`${field}`} inputMode="numeric" value={billNo ?? ""} placeholder={suggestedBillNo}
              onChange={(e) => setBillNo(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            <span className={label}>Date</span>
            <input className={`${field}`} type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={label}>Customer</span>
            <CustomerSearchField
              className={field}
              value={customerName}
              selectedCustomerId={customerId}
              disabled={!editable}
              placeholder="Name or phone"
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
              placeholder={needsMobile(payment, customerName, customerAddress) ? "10-digit mobile" : "Mobile (optional)"}
              onChangeName={onCustomerPhoneChange}
              onSelectCustomer={selectCustomer}
            />
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={label}>Bill Type</span>
            <select className={`${field} uppercase`} value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="credit">Credit</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className={label}>Address</span>
            <textarea className={`${field} resize-none py-1`} value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} />
          </div>
        </div>
          {session?.transcript && (
            <div className="col-span-full">
              <button className="text-xs text-slate-500 underline" onClick={() => setShowTranscript((v) => !v)}>
                {showTranscript ? "Hide" : "Show"} what was heard
              </button>
              {showTranscript && <p className="mt-1 max-h-24 overflow-y-auto rounded bg-slate-50 p-2 text-xs whitespace-pre-wrap">{session.transcript}</p>}
            </div>
          )}
      </section>

      {/* Item grid */}
      <section className="bill-lines min-h-36 flex-1 overflow-auto rounded-lg border border-slate-300 bg-white">
        <table className="w-full min-w-[820px] table-fixed border-collapse tabular-nums">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className={`${th} w-[3.5%] text-center`}>#</th>
              <th className={`${th} w-[14%] text-left`}>Part Number</th>
              <th className={`${th} text-left`}>Part Name</th>
              <th className={`${th} w-[10%] text-left`}>Company</th>
              <th className={`${th} w-[6%] text-right`}>Stock</th>
              <th className={`${th} w-[6%] text-right`}>Qty</th>
              <th className={`${th} w-[9%] text-right`}>Rate</th>
              <th className={`${th} w-[7%] text-right`}>Disc %</th>
              <th className={`${th} w-[9.5%] text-right`}>Net Rate</th>
              <th className={`${th} w-[11%] text-right`}>Amount</th>
              {editable && (
                <th scope="col" aria-label="Remove item" className={th + " w-9 text-center"}>
                  <Icon name="trash" size={14} className="mx-auto" />
                </th>
              )}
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
              <ItemEntry td={td} onPick={(it) => {
                const key = pickItem(it, null);
                focusCell(key, "qty");
              }} />
            )}
          </tbody>
        </table>
        {lines.length === 0 && (
          <p className="py-2 text-center text-slate-400">Type a part number or part name in the green row and press Enter.</p>
        )}
      </section>

      <section className="bill-totals grid grid-cols-[1fr_1.25fr_1fr] gap-2">
        <div className="space-y-1 rounded-lg border border-slate-300 bg-white px-2 py-1">
          <p className="text-xs font-semibold text-slate-500 uppercase">Bill Breakdown</p>
          <div className="flex justify-between"><span>Gross Amount</span><span className="text-right">{money(total)}</span></div>
          <div className="flex items-center justify-between gap-2">
            <span>Pkg.&amp;Fwd.</span>
            {isOwner ? (
              <input className={`${field} max-w-28 text-right`} inputMode="decimal" value={pkgFwd} placeholder="0"
                onChange={(e) => setPkgFwd(e.target.value)} />
            ) : <span className="text-right">{money(0)}</span>}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Round Off</span>
            <input className={`${field} max-w-28 text-right`} inputMode="decimal" value={roundOff} placeholder="0.00"
              onChange={(e) => setRoundOff(e.target.value)} />
          </div>
        </div>

        <div className="space-y-1 rounded-lg border border-slate-300 bg-white px-2 py-1">
          <p className="text-xs font-semibold text-slate-500 uppercase">Payment Summary</p>
          <div className="flex items-center justify-between gap-2">
            <span>Previous Balance
              {isOwner && prevOverride !== null && prevBalance != null && Number(prevOverride) !== prevBalance && (
                <button className="ml-1 text-[11px] text-emerald-700 underline" onClick={() => setPrevOverride(null)}>use {money(prevBalance)}</button>
              )}
            </span>
            {isOwner ? (
              <input className={`${field} max-w-28 text-right`} inputMode="decimal" placeholder="0"
                value={prevOverride ?? (prevBalance ? String(prevBalance) : "")}
                onChange={(e) => setPrevOverride(e.target.value)} />
            ) : <span className="text-right">{money(prevBalance ?? 0)}</span>}
          </div>
          <PaymentSummary bill={bill} showBalance={!!sessionId} />
        </div>

        <div className="flex flex-col justify-between rounded-lg border-2 border-emerald-700 bg-white px-2 py-1 tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <p className="text-xs font-semibold text-slate-500">Current Bill Total</p>
            <p className="ml-auto text-xl font-extrabold">₹ {money(grand)}</p>
          </div>
          {!sessionId && (
            <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-x-1 border-t border-slate-200">
              <p className="text-xs font-semibold text-slate-500">
                {balance === null ? "Balance Due" : balanceLabel(balance)}
              </p>
              <p className={['ml-auto text-lg font-bold', balance === null ? "text-slate-400" : balance > 0 ? "text-red-700" : "text-emerald-700"].join(" ")}>
                {balance === null ? "—" : "₹ " + money(Math.abs(balance))}
              </p>
            </div>
          )}
          {error && <p className="text-xs text-red-700">{error}</p>}
          {editable && (
            <div className="mt-1 flex gap-2">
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
  const models = item?.vehicle_models.filter(m => m !== "ALL") ?? [];
  const partName = item ? (item.description + (models.length ? " · " + models.join("/") : "")).toUpperCase() : "";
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
      <td className={td + " text-center text-slate-500"}>{index + 1}</td>
      <td className={`${td} font-mono text-xs`}>{item?.part_number ?? ""}</td>
      <td className={td}>
        {item ? (
          !line.checked && editable ? (
            <button type="button" className="text-left font-semibold text-emerald-800 underline underline-offset-2" onClick={onInclude}>
              {partName}
            </button>
          ) : <span>{partName}</span>
        ) : (
          <span className="text-red-700">Not found: “{line.heard_text || line.english_name}”</span>
        )}
        {line.heard_text && item && <span className="ml-2 text-[11px] text-slate-400">heard “{line.heard_text}”</span>}
        {editable && (
          <span className="inline-flex max-w-full flex-wrap gap-1 align-middle">
            {line.alternatives.filter((a) => a !== line.item_id).slice(0, 3).map((a) => {
              const alt = bill.items.get(a);
              return alt ? (
                <button key={a} className="rounded border border-slate-300 bg-white px-1.5 text-[11px] hover:bg-slate-50" onClick={() => onAlternative(a)}
                  title="Swap to this part">↔ {voiceOptionLabel(alt)}</button>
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
          onChange={(e) => { if (/^\d*$/.test(e.target.value)) onChange({ qty: Number(e.target.value) }); }}
          onBlur={() => { if (line.qty <= 0) onChange({ qty: 1 }); }}
          onKeyDown={(e) => next(e, isOwner ? "disc" : "entry")} />
      </td>
      {p && item ? (
        <>
          <td className={`${td} text-right`}>
            {isOwner && editable ? (
              <input className={cellIn} inputMode="decimal" data-line={line.key} data-cell="rate" value={line.rateText ?? p.rate}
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
              <input className={cellIn} inputMode="decimal" data-line={line.key} data-cell="net" value={line.priceText ?? p.price}
                onChange={(e) => onChange(patchPrice(e.target.value))} onKeyDown={(e) => next(e, "entry")} />
            ) : money(p.price)}
          </td>
          <td className={td + " text-right font-semibold"}>{money(p.amount)}</td>
        </>
      ) : (
        <td className={td} colSpan={4} />
      )}
      {editable && (
        <td className="border-b border-slate-200 text-center align-middle">
          <button type="button" className="remove-line mx-auto flex size-7 items-center justify-center rounded text-slate-500 hover:bg-red-50 hover:text-red-600"
            title="Remove line" aria-label="Remove line" onClick={onRemove}>×</button>
        </td>
      )}
    </tr>
  );
}

/**
 * The green entry row: type a part code or name; ↑/↓ to choose, Enter to add.
 * An exact part-code match is first, so typing the code + Enter adds it straight away.
 */
function ItemEntry({ td, onPick }: { td: string; onPick: (item: ItemInfo) => void }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<{ label: string; items: ItemInfo[] }>({ label: "", items: [] });
  const highlighted = useRef<HTMLTableRowElement>(null);

  const { rows, searching, error } = useItemSearch(q, open);
  const shown = !open ? [] : searching ? rows : q.trim() === "" ? recent.items : [];

  function choose(it: ItemInfo | undefined) {
    if (!it) return;
    rememberItem(it.id);
    if (q.trim()) rememberSearch(q);
    onPick(it);
    setQ("");
    setOpen(false);
  }

  const activeId = shown[active]?.id;
  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, active]);

  // Reuse the invoice table so suggestions and billed items share every column and scrollbar.
  const cell = td + " !py-1.5";
  return (
    <>
      <tr className="sticky top-7 z-[5] bg-emerald-50">
        <td className={td + " text-center text-slate-400"}>▸</td>
        <td className={td} colSpan={10}>
          <input id="bill-item-entry" autoComplete="off" aria-label="Search parts" enterKeyHint="search"
            className="h-8 w-full rounded border border-emerald-400 bg-white px-2 text-[13px] outline-none focus:ring-2 focus:ring-emerald-200"
            placeholder="Search part number, name, company or model"
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
            onFocus={() => {
              setOpen(true);
              setActive(0);
              loadRecentItems().then(setRecent);
            }}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, Math.max(0, shown.length - 1))); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); choose(shown[active]); }
              else if (e.key === "Escape") { setOpen(false); setQ(""); }
            }} />
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        </td>
      </tr>
      {shown.length > 0 && !q.trim() && (
        <tr><td colSpan={11} className="px-3 py-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{recent.label}</td></tr>
      )}
      {shown.map((r, i) => {
        const models = r.vehicle_models.filter(m => m !== "ALL");
        const rate = money(Number(r.mrp ?? 0));
        return (
          <tr key={r.id} ref={i === active ? highlighted : null}
            className={"cursor-pointer scroll-mt-20 " + (i === active ? "bg-emerald-100" : "hover:bg-slate-50")}
            onMouseDown={e => e.preventDefault()}
            onClick={() => choose(r)}
            onMouseMove={() => setActive(i)}>
            <td className={cell + " text-center text-xs text-slate-400"}>{i + 1}</td>
            <td className={cell + " font-mono text-xs"}>{r.part_number}</td>
            <td className={cell + " uppercase"}>{r.description}{models.length ? " · " + models.join("/") : ""}</td>
            <td className={cell + " text-xs uppercase text-slate-500"}>{r.brand}</td>
            <td className={cell + " text-right " + (r.qty > 0 ? "text-slate-600" : "font-semibold text-red-600")}>{r.qty > 0 ? r.qty : "Out"}</td>
            <td className={cell} />
            <td className={cell + " text-right"}>{rate}</td>
            <td className={cell + " text-right text-slate-500"}>—</td>
            <td className={cell + " text-right font-semibold"}>{rate}</td>
            <td className={cell} />
            <td className={cell} />
          </tr>
        );
      })}
    </>
  );
}

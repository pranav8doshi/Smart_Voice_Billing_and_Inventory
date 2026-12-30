"use client";

import { useEffect } from "react";
import { DateField } from "../DateField";
import { Icon } from "../Icon";
import { editPricing } from "@/lib/billEdit";
import { rupees } from "@/lib/format";
import { balanceLabel } from "@/lib/payments";
import { validAmount } from "@/lib/validation";
import { validStockQty } from "@/lib/inventory/bulk";
import type { EditState } from "./EditBill";
import { BillHead, ItemEntry, focusCell, focusEntry, field, label, td, cellIn, money } from "./BillGrid";

const panel = "space-y-1 rounded-lg border border-slate-300 bg-white px-2 py-1";
const split = "flex items-center justify-between gap-2";
const heading = "text-xs font-semibold text-slate-500 uppercase";

export function DesktopEditBill({ state }: { state: EditState }) {
  const { bill, rows, patch, add, remove, field: bind, setDate, busy, issue, valid, error,
    subtotal, total, received, setPaid, balanceAfter: balance, payable, save, cancel } = state;
  const canSave = valid && balance !== null && !busy;
  const message = issue || error || (balance === null ? "Check amount received." : "");

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (busy || e.isComposing || document.querySelector("#account-menu:popover-open, #tablet-menu:popover-open")) return;
      if (e.key === "F2") { e.preventDefault(); focusEntry(); }
      else if (e.key === "F10" || (e.ctrlKey && e.key.toLowerCase() === "s")) {
        e.preventDefault();
        if (canSave) void save();
      } else if (e.ctrlKey && e.key === "Delete") { e.preventDefault(); cancel(); }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [busy, canSave, save, cancel]);

  return (
    <fieldset disabled={busy} className="bill-grid flex min-w-0 flex-col gap-1 px-3 py-1 text-[13px]">
      {/* Title bar */}
      <div className="flex items-center justify-between">
        <h1 className="text-base leading-5 font-bold">Edit Bill #{bill.bill_no ?? bill.id} · {rupees(bill.total)}</h1>
        <p className="text-xs text-slate-500">
          <kbd className="kbd">F2</kbd> add item · <kbd className="kbd">Enter</kbd> next · <kbd className="kbd">F10</kbd>/<kbd className="kbd">Ctrl+S</kbd> save · <kbd className="kbd">Ctrl+Del</kbd> cancel
        </p>
      </div>

      <section className="bill-fields grid grid-cols-[1fr_1.4fr_1fr] gap-x-4 gap-y-1 rounded-lg border border-slate-300 bg-white px-2 py-1">
        {([["bill_no","Bill No"],["customer_name","Customer"],["payment_mode","Bill Type"],
          ["bill_date","Date"],["customer_phone","Mobile"],["customer_address","Address"]] as const).map(([key, title]) =>
          <div key={key} className="flex items-center gap-2">
            <span className={label}>{title}</span>
            {key === "bill_date" ? <DateField className={field} value={bind(key).value} onChange={setDate} /> :
              key === "payment_mode" ? <select className={field + " uppercase"} aria-label={title} {...bind(key)}>
                <option value="cash">Cash</option><option value="upi">UPI</option>
                {(bill.customer_id || bill.payment_mode === "credit") && <option value="credit">Credit</option>}
              </select> :
              <input aria-label={title} className={field} inputMode={key === "bill_no" ? "numeric" : key === "customer_phone" ? "tel" : "text"} {...bind(key)} />}
          </div>)}
      </section>
      <p className="text-xs text-slate-500">Contact and part details change on this bill only. The linked account stays the same.</p>
      <section className="bill-lines min-h-36 flex-1 overflow-auto rounded-lg border border-slate-300 bg-white">
        <table className="w-full min-w-[820px] table-fixed border-collapse tabular-nums">
          <BillHead editable />
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.key} className="hover:bg-slate-50 focus-within:bg-emerald-50">
                <td className={td + " text-center text-slate-500"}>{index + 1}</td>
                <td className={td}><input aria-label={"Part number " + (index + 1)} className={cellIn + " !text-left font-mono"}
                  value={row.part} onChange={e => patch(row.key, { part: e.target.value })} /></td>
                <td className={td}>
                  <input aria-label={"Part name " + (index + 1)} className={cellIn + " !text-left uppercase"} title={row.name}
                    value={row.name} onChange={e => patch(row.key, { name: e.target.value })} />
                  <input aria-label={"Bike models " + (index + 1)} placeholder="Bike models" className={cellIn + " !h-6 !text-left text-slate-500"}
                    value={row.model} onChange={e => patch(row.key, { model: e.target.value })} />
                </td>
                <td className={td + " uppercase text-slate-500"}>{row.brand || "—"}</td>
                <td className={td + " text-right"} title="Current stock">{row.item_id === null ? "Deleted" : row.stock ?? "—"}</td>
                {([["qty","qty","Quantity","rate"],["mrp","rate","MRP","disc"],
                  ["discount","disc","Discount %","net"],["price","net","Net rate","entry"]] as const).map(([key, cell, title, next]) =>
                  <td key={cell} className={td}>
                    <input className={cellIn} inputMode={key === "qty" ? "numeric" : "decimal"} data-cell={cell}
                      data-line={row.key} aria-label={title + " " + (index + 1)} value={row[key]}
                      onFocus={e => e.target.select()}
                      onChange={e => patch(row.key, key === "qty" ? { qty: e.target.value } : editPricing(row, key, e.target.value))}
                      onKeyDown={e => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        if (next === "entry") focusEntry();
                        else focusCell(String(row.key), next);
                      }} />
                  </td>)}
                <td className={td + " text-right font-semibold"}>
                  {validAmount(row.price, false, 8) && validStockQty(row.qty)
                    ? money(Math.round(Number(row.price) * 100) * Number(row.qty) / 100) : "—"}
                </td>
                <td className={td}><button aria-label={"Remove " + row.name}
                  className="remove-line mx-auto flex size-7 items-center justify-center rounded text-slate-500 hover:bg-red-50 hover:text-red-600"
                  onClick={() => remove(row.key)}>×</button></td>
              </tr>
            ))}
            <ItemEntry td={td} onPick={item => focusCell(String(add(item)), "qty")} />
          </tbody>
        </table>
      </section>
      <section className="bill-totals grid grid-cols-[1fr_1.25fr_1fr] gap-2 tabular-nums">
        <div className={panel}>
          <p className={heading}>Bill Breakdown</p>
          <div className={split}><span>Gross Amount</span>{Number.isFinite(subtotal) ? money(subtotal / 100) : "—"}</div>
          {([["pkg_fwd","Pkg.&Fwd."],["scheme","Scheme"],["round_off","Round Off"]] as const).map(([key, title]) =>
            <label className={split} key={key}>{title}
              <input className={field + " max-w-28 text-right"} inputMode={key === "round_off" ? "text" : "decimal"}
                {...bind(key)} onFocus={e => e.target.select()} /></label>)}
        </div>
        <div className={panel}>
          <p className={heading}>Payment Summary</p>
          <div className={split}><span>Previous balance</span>{rupees(bill.previous_balance)}</div>
          <div className={split + " border-t border-slate-200 pt-1 font-semibold"}><span>Total Payable</span>{valid ? rupees(payable) : "—"}</div>
          <label className={split}>Amount Received ₹
            <input className={field + " max-w-28 text-right"} inputMode="decimal" disabled={!bill.customer_id || !valid}
              value={valid ? received : ""} onFocus={e => e.target.select()} onChange={e => setPaid(e.target.value)} /></label>
          {!bill.customer_id && valid && total !== bill.total && <p>{total > bill.total ? "Collect" : "Refund"} {rupees(Math.abs(total - bill.total))}</p>}
          <p className="text-xs text-slate-500">Separate payments stay unchanged.</p>
        </div>
        <div className="flex flex-col justify-between rounded-lg border-2 border-emerald-700 bg-white px-2 py-1 tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <p className="text-xs font-semibold text-slate-500">Current Bill Total</p>
            <p className="ml-auto text-xl font-extrabold">{valid ? rupees(total) : "—"}</p>
          </div>
          {valid && (
            <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-x-1 border-t border-slate-200">
              <p className="text-xs font-semibold text-slate-500">
                {balance === null ? "Balance Due" : balanceLabel(balance)}
              </p>
              <p className={['ml-auto text-lg font-bold', balance === null ? "text-slate-400" : balance > 0 ? "text-red-700" : "text-emerald-700"].join(" ")}>
                {balance === null ? "—" : "₹ " + money(Math.abs(balance))}
              </p>
            </div>
          )}
          {message && <p role="alert" className="text-xs text-red-700">{message}</p>}
          <div className="mt-1 flex gap-2">
              <button className="h-10 flex-1 rounded-lg border border-slate-300 bg-white font-medium text-red-700 hover:bg-red-50" onClick={cancel} disabled={busy}>
                Cancel
              </button>
              <button className="inline-flex h-10 flex-[2] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 font-semibold whitespace-nowrap text-white hover:bg-emerald-800 disabled:opacity-50"
                onClick={save} disabled={!canSave}>
                {busy ? "Saving…" : <><Icon name="save" size={18} /> Save (F10)</>}
              </button>
            </div>
        </div>
      </section>
    </fieldset>
  );
}

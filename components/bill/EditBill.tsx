"use client";

import { useState } from "react";
import { ItemSearch } from "@/components/ItemSearch";
import type { Bill } from "@/lib/billLayout";
import { rupees } from "@/lib/format";
import { validStockQty } from "@/lib/inventory/bulk";
import { balanceLabel, paymentSummary } from "@/lib/payments";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { validAmount } from "@/lib/validation";

type Row = {
  key: number; id?: number; item_id?: number; name: string; qty: string; price: string;
};

export function EditBill({ bill, cancel, saved }: { bill: Bill; cancel: () => void; saved: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => bill.bill_items.map(l => ({
    key: l.id, id: l.id, item_id: l.item_id, name: l.description, qty: String(l.qty), price: String(l.unit_price),
  })));
  const [picking, setPicking] = useState(false);
  const [paid, setPaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const original = bill.received ?? (bill.payment_mode === "credit" ? 0 : bill.total);
  const subtotal = rows.reduce((sum, r) => sum + Math.round(Number(r.price) * 100) * Number(r.qty), 0);
  const extras = (bill.pkg_fwd ?? 0) - (bill.scheme ?? 0) + (bill.round_off ?? 0);
  const total = (subtotal + Math.round(extras * 100)) / 100;
  const valid = rows.length > 0 && rows.every(r => validStockQty(r.qty) && Number(r.qty) > 0 &&
    validAmount(r.price, false, 8)) && total >= 0 && total < 1e10;
  // Walk-in sales have no ledger. Keep the original net balance on detached bills too.
  const received = paid ?? (bill.customer_id ? String(original) : (original + total - bill.total).toFixed(2));
  const { balanceAfter } = paymentSummary(bill.previous_balance ?? 0, total, received);

  function patch(key: number, fields: Partial<Row>) {
    setRows(rows.map(r => r.key === key ? { ...r, ...fields } : r));
  }

  async function save() {
    if (busy || !valid || balanceAfter === null) return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabaseBrowser().rpc("edit_bill", {
        target: bill.id, expected: bill.revision, paid: Number(received),
        lines: rows.map(r => ({ id: r.id, item_id: r.item_id, qty: Number(r.qty), price: Number(r.price) })),
      });
      if (error) setError(error.message);
      else saved();
    } catch {
      setError("Save could not be confirmed. Reload the bill before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return <fieldset disabled={busy} className="mx-auto max-w-xl space-y-3 p-4">
    <h1 className="text-xl font-bold">Edit bill #{bill.bill_no ?? bill.id}</h1>
    <p>{bill.customer_name || "Walk-in"} · Original total {rupees(bill.total)}</p>
    {rows.map(r => <div className="card space-y-2" key={r.key}>
      <div className="flex items-center justify-between gap-2">
        <strong>{r.name}</strong>
        <button className="min-h-10 text-sm text-red-700" onClick={() => setRows(rows.filter(x => x.key !== r.key))}>Remove</button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button className="stepper" aria-label={"Decrease " + r.name} disabled={Number(r.qty) <= 1}
            onClick={() => patch(r.key, { qty: String(Number(r.qty) - 1) })}>−</button>
          <input className="input !w-20 text-center !px-1" aria-label={"Quantity of " + r.name} inputMode="numeric"
            value={r.qty} onChange={e => patch(r.key, { qty: e.target.value })} />
          <button className="stepper" aria-label={"Increase " + r.name}
            onClick={() => patch(r.key, { qty: String(Number(r.qty) + 1) })}>+</button>
        </div>
        {r.id ? <span>{rupees(Number(r.price))} each</span> :
          <label className="text-xs">Price each ₹<input className="input !w-28" inputMode="decimal"
            value={r.price} onChange={e => patch(r.key, { price: e.target.value })} /></label>}
      </div>
    </div>)}
    <button className="btn-secondary w-full" onClick={() => setPicking(!picking)}>{picking ? "Close search" : "+ Add item"}</button>
    {picking && <ItemSearch autoFocus onPick={item => {
      setRows([...rows, { key: Math.min(0, ...rows.map(r => r.key)) - 1, item_id: item.id,
        name: item.brand + " " + item.description, qty: "1", price: String(item.mrp) }]);
      setPicking(false);
    }} />}
    <div className="card space-y-2">
      <strong>{valid ? "New total " + rupees(total) : "Keep at least one item and check quantities and prices."}</strong>
      <label className="block text-sm">Amount received on this bill ₹
        <input className="input" inputMode="decimal" value={valid ? received : ""} disabled={!valid || !bill.customer_id}
          onChange={e => setPaid(e.target.value)} /></label>
      {!bill.customer_id && valid && total !== bill.total && <p className="text-sm">No linked account.{" "}
        {total > bill.total ? "Collect" : "Refund"} {rupees(Math.abs(total - bill.total))}.</p>}
      {valid && (balanceAfter === null ? <p role="alert">Check the amount received.</p> :
        <p>{balanceLabel(balanceAfter)} {rupees(Math.abs(balanceAfter))}</p>)}
      <p className="text-sm text-slate-600">Saving updates stock. Separate payments stay unchanged.</p>
    </div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex gap-2">
      <button className="btn-secondary" onClick={cancel}>Cancel</button>
      <button className="btn-primary flex-1" disabled={!valid || balanceAfter === null || picking} onClick={save}>
        {busy ? "Saving…" : "Save changes"}
      </button>
    </div>
  </fieldset>;
}

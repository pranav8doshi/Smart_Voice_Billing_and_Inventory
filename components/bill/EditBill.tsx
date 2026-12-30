"use client";

import { useState } from "react";
import { DesktopEditBill } from "./DesktopEditBill";
import { useBillGrid } from "@/lib/useIsDesktop";
import { ItemSearch, type ItemInfo } from "@/components/ItemSearch";
import type { Bill } from "@/lib/billLayout";
import { rupees, formatDate, isoDate } from "@/lib/format";
import { validStockQty } from "@/lib/inventory/bulk";
import { balanceLabel, paymentSummary } from "@/lib/payments";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { mobileNumber, validAmount } from "@/lib/validation";
import { discountFor, editPricing, savedDiscount, type Pricing } from "@/lib/billEdit";

type Row = Pricing & {
  brand?: string; stock?: number; key: number; id?: number; item_id?: number | null; name: string; part: string; model: string; qty: string;
};

type Props = { bill: Bill; cancel: () => void; saved: () => void };

function useEditBill({ bill, saved, cancel }: Props) {
  const [rows, setRows] = useState<Row[]>(() => bill.bill_items.map(l => {
    const mrp = l.mrp ?? l.items?.mrp ?? l.unit_price;
    return { brand: l.items?.brand, stock: l.items?.qty, key: l.id, id: l.id, item_id: l.item_id, name: l.description, qty: String(l.qty),
      part: l.part_number ?? l.items?.part_number ?? "", price: String(l.unit_price),
      model: l.model_text ?? l.items?.vehicle_models?.join(", ") ?? "",
      mrp: String(mrp), discount: String(l.discount_pct ?? discountFor(mrp, l.unit_price)) };
  }));
  const [details, setDetails] = useState({
    bill_no: String(bill.bill_no ?? bill.id),
    bill_date: formatDate(bill.bill_date || bill.created_at),
    customer_name: bill.customer_name ?? "", customer_phone: bill.customer_phone ?? "",
    customer_address: bill.customer_address ?? "", payment_mode: bill.payment_mode,
    pkg_fwd: String(bill.pkg_fwd ?? 0), scheme: String(bill.scheme ?? 0), round_off: String(bill.round_off ?? 0),
  });
  function field(key: keyof typeof details) {
    return { value: details[key], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setDetails({ ...details, [key]: e.target.value }) };
  }
  const [picking, setPicking] = useState(false);
  const [paid, setPaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const original = bill.received ?? (bill.payment_mode === "credit" ? 0 : bill.total);
  const subtotal = rows.reduce((sum, r) => sum + Math.round(Number(r.price) * 100) * Number(r.qty), 0);
  const extras = Number(details.pkg_fwd) - Number(details.scheme) + Number(details.round_off);
  const total = (subtotal + Math.round(extras * 100)) / 100;
  const phone = details.customer_phone === bill.customer_phone ? details.customer_phone : mobileNumber(details.customer_phone);
  const issue = !/^\d+$/.test(details.bill_no) || !Number.isSafeInteger(Number(details.bill_no)) || Number(details.bill_no) < 1 || !isoDate(details.bill_date)
    ? "Enter a valid bill number and date."
    : details.customer_phone && !phone ? "Enter a 10-digit mobile number."
    : !rows.length ? "Keep at least one item."
    : rows.some(r => !r.name.trim() || !validStockQty(r.qty) || Number(r.qty) <= 0 ||
      !validAmount(r.price, false, 8) || !validAmount(r.mrp, false, 8) ||
      !validAmount(r.discount || "0") || Number(r.discount) > 100)
    ? "Check item names, quantities, prices and discounts (0–100%)."
    : !validAmount(details.pkg_fwd, false, 8) || !validAmount(details.scheme, false, 8) ||
      !validAmount(details.round_off, true, 8) || total < 0 || total >= 1e10 || subtotal >= 1e12
    ? "Check charges, scheme discount and round off." : "";
  const valid = !issue;
  // Walk-in sales have no ledger. Keep the original net balance on detached bills too.
  const received = paid ?? (bill.customer_id ? String(original) : (original + total - bill.total).toFixed(2));
  const { balanceAfter, payable } = paymentSummary(bill.previous_balance ?? 0, total, received);

  function patch(key: number, fields: Partial<Row>) {
    setRows(rows.map(r => r.key === key ? { ...r, ...fields } : r));
  }

  async function save() {
    if (busy || !valid || balanceAfter === null) return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabaseBrowser().rpc("revise_bill", {
        target: bill.id, expected: bill.revision, paid: Number(received),
        details: { ...details, bill_date: isoDate(details.bill_date), customer_phone: phone ?? "" },
        lines: rows.map(r => ({ id: r.id, item_id: r.item_id, qty: Number(r.qty), price: Number(r.price),
          description: r.name, part_number: r.part, model_text: r.model, mrp: Number(r.mrp), discount_pct: savedDiscount(r) })),
      });
      if (error) setError(error.message);
      else saved();
    } catch {
      setError("Save could not be confirmed. Reload the bill before trying again.");
    } finally {
      setBusy(false);
    }
  }

  function add(item: ItemInfo) {
    const key = Math.min(0, ...rows.map(r => r.key)) - 1;
    setRows([...rows, { key, item_id: item.id, brand: item.brand, stock: item.qty,
      name: item.brand + " " + item.description, qty: "1", part: item.part_number ?? "",
      model: item.vehicle_models?.join(", ") ?? "", mrp: String(item.mrp ?? 0), discount: "0", price: String(item.mrp ?? 0) }]);
    setPicking(false);
    return key;
  }
  const setDate = (bill_date: string) => setDetails({ ...details, bill_date });
  const remove = (key: number) => setRows(rows.filter(r => r.key !== key));
  return { bill, rows, patch, add, remove, field, setDate, picking, setPicking, busy, issue, valid, error,
    subtotal, total, received, setPaid, balanceAfter, payable, save, cancel };
}

export type EditState = ReturnType<typeof useEditBill>;

export function EditBill(props: Props) {
  const state = useEditBill(props);
  if (useBillGrid()) return <DesktopEditBill state={state} />;
  const { bill, rows, patch, add, remove, field, setDate, picking, setPicking, busy, issue, valid, error,
    subtotal, total, received, setPaid, balanceAfter, save, cancel } = state;
  return <fieldset disabled={busy} className="mx-auto max-w-xl space-y-3 p-4">
    <h1 className="text-xl font-bold">Edit bill #{bill.bill_no ?? bill.id}</h1>
    <p>{bill.customer_name || "Walk-in"} · Original total {rupees(bill.total)}</p>
    <div className="card grid grid-cols-2 gap-2 text-sm">
      <label>Bill number<input className="input" inputMode="numeric" {...field("bill_no")} /></label>
      <label>Bill date<input className="input min-w-0" type="date" value={isoDate(field("bill_date").value)}
        onChange={e => setDate(formatDate(e.target.value))} /></label>
      <label>Customer name<input className="input" {...field("customer_name")} /></label>
      <label>Mobile<input className="input" inputMode="tel" {...field("customer_phone")} /></label>
      <label className="col-span-2">Address<input className="input" {...field("customer_address")} /></label>
      <p className="col-span-2 text-xs text-slate-600">Contact changes appear on this bill only. The linked account stays the same.</p>
    </div>
    <h2 className="font-semibold">Items</h2>
    <p className="text-sm text-slate-600">Names, part numbers and prices apply only to this bill. To change the stock item, remove it and add the correct one.</p>
    {rows.map(r => <div className="card space-y-2" key={r.key}>
      {r.item_id === null && <p className="text-sm text-amber-800">Deleted item. Changes affect this bill only.</p>}
      <div className="flex items-center justify-between gap-2">
        <label className="flex-1 text-sm">Item name<input className="input" value={r.name}
          onChange={e => patch(r.key, { name: e.target.value })} /></label>
        <button className="min-h-10 text-sm text-red-700" onClick={() => remove(r.key)}>Remove</button>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <label>Part number<input className="input" value={r.part}
          onChange={e => patch(r.key, { part: e.target.value })} /></label>
        <label>Bike models<input className="input" value={r.model}
          onChange={e => patch(r.key, { model: e.target.value })} /></label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(["mrp", "discount", "price"] as const).map(k =>
          <label key={k} className="text-xs">{k === "mrp" ? "MRP ₹" : k === "discount" ? "Discount %" : "Net rate ₹"}
            <input className="input !px-2" inputMode="decimal" value={r[k]}
              onChange={e => patch(r.key, editPricing(r, k, e.target.value))} />
          </label>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button className="stepper" aria-label={"Decrease " + r.name} disabled={Number(r.qty) <= 1}
            onClick={() => patch(r.key, { qty: String(Number(r.qty) - 1) })}>−</button>
          <input className="input !w-20 text-center !px-1" aria-label={"Quantity of " + r.name} inputMode="numeric"
            value={r.qty} onChange={e => patch(r.key, { qty: e.target.value })} />
          <button className="stepper" aria-label={"Increase " + r.name}
            onClick={() => patch(r.key, { qty: String(Number(r.qty) + 1) })}>+</button>
        </div>
        {validAmount(r.price, false, 8) && validStockQty(r.qty) &&
          <strong>{rupees(Math.round(Number(r.price) * 100) * Number(r.qty) / 100)}</strong>}
      </div>
    </div>)}
    <button className="btn-secondary w-full" onClick={() => setPicking(!picking)}>{picking ? "Close search" : "+ Add item"}</button>
    {picking && <ItemSearch autoFocus onPick={add} />}
    <div className="card space-y-2">
      {valid && <p>Items {rupees(subtotal / 100)}</p>}
      <div className="grid grid-cols-2 gap-2 text-sm">
        <label>Packing &amp; forwarding ₹<input className="input" inputMode="decimal" {...field("pkg_fwd")} /></label>
        <label>Scheme discount ₹<input className="input" inputMode="decimal" {...field("scheme")} /></label>
        <label>Round off ₹<input className="input" inputMode="text" {...field("round_off")} /></label>
        <label>Payment mode<select className="input" {...field("payment_mode")}>
          <option value="cash">Cash</option><option value="upi">UPI</option>
          {(bill.customer_id || bill.payment_mode === "credit") && <option value="credit">Credit</option>}
        </select></label>
      </div>
      {valid ? <strong className="block">New total {rupees(total)}</strong> : <p role="alert" className="text-red-700">{issue}</p>}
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

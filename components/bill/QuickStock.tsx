"use client";

import { useEffect, useRef, useState } from "react";
import { itemLabel, rupees } from "@/lib/format";
import { validStockQty } from "@/lib/inventory/bulk";
import { stockQuote } from "@/lib/inventory/billStock";
import { rememberItem } from "@/lib/recentItems";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { normalizeText } from "@/lib/text/normalize";
import { validAmount } from "@/lib/validation";
import { toItemInfo } from "../ItemSearch";
import { linePricing, type BillState } from "./useBillEditor";

type Props = { bill: BillState; stock: NonNullable<BillState["stock"]> };

export function QuickStock({ bill, stock }: Props) {
  const { item, lineKey, query } = stock;
  const target = bill.lines.find(l => l.key === lineKey);
  const correcting = !!item && target?.item_id === item.id;
  const other = item ? bill.billLines.filter(l => l.item_id === item.id && l.key !== lineKey)
    .reduce((sum, l) => sum + l.qty, 0) : 0;
  const [name, setName] = useState(query || target?.english_name || target?.heard_text || "");
  const [brand, setBrand] = useState("");
  const [part, setPart] = useState("");
  const [models, setModels] = useState("");
  const [mrp, setMrp] = useState("");
  const [discount, setDiscount] = useState("");
  const [cost, setCost] = useState("");
  const [count, setCount] = useState("");
  const [quantity, setQuantity] = useState(String(target?.qty || 1));
  const [expected, setExpected] = useState(item?.qty);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  const rate = correcting && target ? linePricing(target, item).price : item?.mrp ?? Number(mrp);
  const quote = stockQuote(count, quantity, other, rate, discount);
  const price = quote?.price ?? rate;
  const close = () => bill.setStock(null);

  async function save() {
    if (saving || !bill.isOwner) return;
    if (!item && (!name.trim() || !brand.trim())) return setError("Enter the company and part name.");
    if (!item && (!validAmount(mrp, false, 8) || (cost && !validAmount(cost, false, 8)))) {
      return setError("Enter valid prices with up to two decimal places.");
    }
    if (discount && (!validAmount(discount) || Number(discount) > 100)) return setError("Enter a discount between 0 and 100%.");
    if (!quote || quote.remaining < 0) return setError("Enter whole quantities. Physical stock must cover the entire bill.");
    const vehicles = models.split(/[,/]/).map(v => v.trim().toUpperCase()).filter(Boolean);
    const p = item ? { id: item.id, expected } : {
      brand: brand.trim(), description: name.trim(), description_norm: normalizeText(name.trim()),
      part_number: part.trim(), vehicle_models: vehicles.length ? vehicles : ["ALL"],
      mrp, cost_price: cost, min_qty: 2,
    };
    setSaving(true);
    setError("");
    try {
      const sb = supabaseBrowser();
      const { data, error: failure } = await sb.rpc("owner_bill_stock", { p, counted: Number(count), needed: quote.needed });
      if (failure) {
        if (item && failure.message.includes("Stock changed")) {
          const { data: latest } = await sb.from("items").select("qty").eq("id", item.id).single();
          if (latest) {
            setExpected(Number(latest.qty));
            setCount("");
            return setError("Stock changed. Verify the current quantity and enter a fresh physical count.");
          }
        }
        return setError(failure.message);
      }
      const saved = toItemInfo(data);
      rememberItem(saved.id);
      bill.applyStock(saved, Number(quantity), discount ? { disc: discount, unit_price: price } : {});
    } catch {
      setError("Save could not be confirmed. Check Stock before trying again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="stock-heading" onCancel={e => { e.preventDefault(); if (!saving) close(); }}
      className="m-auto max-h-[92dvh] w-[min(94vw,32rem)] overflow-y-auto rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <h2 id="stock-heading" className="text-lg font-semibold">{item ? "Correct stock" : "Add new item & stock"}</h2>
      <p className="mt-1 text-sm text-slate-600">Stock saves now and stays saved if you cancel the bill. The sale is deducted when you finish billing.</p>
      <fieldset disabled={saving} className="mt-4 grid grid-cols-2 gap-3 text-sm">
        {item ? <div className="col-span-2 rounded-xl bg-slate-100 p-3">
          <strong>{itemLabel(item)}</strong><p>Recorded stock: {expected} · Already on other lines: {other}</p>
        </div> : <>
          <label className="col-span-2">Part name *
            <input className="input" value={name} onChange={e => setName(e.target.value)} /></label>
          <label>Company *<input className="input" value={brand} onChange={e => setBrand(e.target.value)} /></label>
          <label>Part number<input className="input" value={part} onChange={e => setPart(e.target.value)} /></label>
          <label className="col-span-2">Bike models<input placeholder="ALL or comma-separated models" className="input" value={models} onChange={e => setModels(e.target.value)} /></label>
          <label className="col-span-2">MRP ₹ *<input className="input" inputMode="decimal" value={mrp} onChange={e => setMrp(e.target.value)} /></label>
          <label className="col-span-2">Bill discount %<input className="input" inputMode="decimal" placeholder="0" value={discount} onChange={e => setDiscount(e.target.value)} /></label>
          <label className="col-span-2">Purchase price ₹<input className="input" inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} /></label>
        </>}
        <label>Physical stock *<input placeholder="Total before sale" className="input" inputMode="numeric" value={count} onChange={e => setCount(e.target.value)} /></label>
        <label>{other && !target ? "Additional quantity" : "Bill quantity"} *<input className="input" inputMode="numeric" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
        <div className="col-span-2 rounded-xl bg-emerald-50 p-3 text-emerald-950" aria-live="polite">
          <p>After billing: <strong>{quote ? quote.remaining < 0 ? "Short by " + -quote.remaining : quote.remaining + " left" : "—"}</strong></p>
          {(item || validAmount(mrp, false, 8)) && validStockQty(quantity) &&
            <p>{rupees(price)} × {quantity} = {rupees(price * Number(quantity))}</p>}
        </div>
        {error && <p role="alert" className="col-span-2 text-red-700">{error}</p>}
        <div className="col-span-2 flex gap-2">
          <button className="btn-secondary" onClick={close}>Cancel</button>
          <button className="btn-primary flex-1" onClick={save}>{saving ? "Saving…" : correcting ? "Save stock & update line" : "Save & add to bill"}</button>
        </div>
      </fieldset>
    </dialog>
  );
}

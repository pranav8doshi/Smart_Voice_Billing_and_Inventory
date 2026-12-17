"use client";
import { validAmount } from "@/lib/validation";
import { Icon } from "@/components/Icon";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel, rupees } from "@/lib/format";
import type { PurchaseLine } from "@/lib/matching/purchase";
import { ItemSearch, toItemInfo, type ItemInfo } from "./ItemSearch";
import { ItemForm } from "./ItemForm";

export type ScanResult = {
  supplier_name: string; invoice_no: string; invoice_date: string; bill_total: number | null;
  lines: PurchaseLine[]; duplicate: boolean; model_used: string; file_paths: string[];
};

type Line = PurchaseLine & { rateText?: string; qtyText?: string; ai_item_id: number | null };

const MATCH_BADGE: Record<PurchaseLine["match"], { text: string; cls: string }> = {
  part_number: { text: "part no ✓", cls: "bg-emerald-100 text-emerald-800" },
  supplier_code: { text: "learned", cls: "bg-emerald-100 text-emerald-800" },
  ai: { text: "check", cls: "bg-amber-100 text-amber-800" },
  none: { text: "not found", cls: "bg-red-100 text-red-700" },
  manual: { text: "added", cls: "bg-sky-100 text-sky-800" },
};

/** Review a scanned supplier bill, or type one in (scan = null), then add everything to stock. */
export function PurchaseEditor({ scan, onSaved, onCancel }: {
  scan: ScanResult | null;
  onSaved: (summary: { id: number; items: number; units: number; total: number }) => void;
  onCancel: () => void;
}) {
  const [supplier, setSupplier] = useState(scan?.supplier_name ?? "");
  const [invoiceNo, setInvoiceNo] = useState(scan?.invoice_no ?? "");
  const [invoiceDate, setInvoiceDate] = useState(scan?.invoice_date || new Date().toISOString().slice(0, 10));
  const [billTotal, setBillTotal] = useState(scan?.bill_total ? String(scan.bill_total) : "");
  const [lines, setLines] = useState<Line[]>(() => (scan?.lines ?? []).map((l) => ({ ...l, ai_item_id: l.item_id })));
  const [items, setItems] = useState<Map<number, ItemInfo>>(new Map());
  const [updateCost, setUpdateCost] = useState(true);
  const [picker, setPicker] = useState<{ lineKey: string | null } | null>(null);
  const [creating, setCreating] = useState<Line | null>(null);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showDupConfirm, setShowDupConfirm] = useState(false);

  const loadItems = useCallback(async (ids: number[]) => {
    const missing = Array.from(new Set(ids)).filter((id) => !items.has(id));
    if (missing.length === 0) return;
    const { data } = await supabaseBrowser()
      .from("items").select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty").in("id", missing);
    setItems((prev) => {
      const next = new Map(prev);
      (data ?? []).forEach((r) => next.set(Number(r.id), toItemInfo(r as ItemInfo)));
      return next;
    });
  }, [items]);

  // Item labels for the scanned lines + supplier names for autocomplete (once).
  useEffect(() => {
    const ids = Array.from(new Set((scan?.lines ?? []).flatMap((l) => [...(l.item_id ? [l.item_id] : []), ...l.alternatives])));
    if (ids.length) {
      supabaseBrowser().from("items")
        .select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty").in("id", ids)
        .then(({ data }) => setItems((prev) => {
          const next = new Map(prev);
          (data ?? []).forEach((r) => next.set(Number(r.id), toItemInfo(r as ItemInfo)));
          return next;
        }));
    }
    supabaseBrowser().from("purchases").select("supplier_name").order("created_at", { ascending: false }).limit(200)
      .then(({ data }) => setSuppliers(Array.from(new Set((data ?? []).map((d) => d.supplier_name)))));
  }, [scan]);

  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const saving = lines.filter((l) => l.checked && l.item_id);
  const linesTotal = useMemo(() => saving.reduce((s, l) => s + (l.rate ?? 0) * l.qty, 0), [saving]);
  const billTotalNum = Number(billTotal) || 0;
  const mismatch = billTotalNum > 0 && Math.abs(billTotalNum - linesTotal) > Math.max(1, billTotalNum * 0.02);

  function pick(item: ItemInfo) {
    setItems((prev) => new Map(prev).set(item.id, item));
    const target = picker?.lineKey;
    if (target) update(target, { item_id: item.id, checked: true });
    else {
      const existing = lines.find((l) => l.item_id === item.id && l.match === "manual");
      if (existing) update(existing.key, { qtyText: undefined, qty: existing.qty + 1, checked: true });
      else setLines((ls) => [...ls, {
        key: `m${Date.now()}`, item_id: item.id, qty: 1, rate: null, checked: true, confidence: "high", match: "manual",
        alternatives: [], supplier_code: "", code_key: "", line_text: "", ai_item_id: null,
      }]);
    }
    setPicker(null);
  }

  async function save(allowDuplicate = false) {
    setErr(null);
    if (!supplier.trim()) return setErr("Enter the supplier name.");
    if (saving.length === 0) return setErr("Tick at least one item.");
    if (billTotal && !validAmount(billTotal)) return setErr("Enter a non-negative invoice total with up to two decimal places.");
    if (saving.some(l => l.rate !== null && !validAmount(l.rateText ?? String(l.rate), false, 8))) {
      return setErr("Enter non-negative rates with up to two decimal places.");
    }
    const bad = saving.find(l => !/^\d+$/.test(l.qtyText ?? String(l.qty)) || l.qty <= 0 || l.qty > 2_147_483_647);
    if (bad) return setErr("Every quantity must be a whole number above 0.");
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("record_purchase", {
      payload: {
        supplier_name: supplier.trim(),
        invoice_no: invoiceNo.trim(),
        invoice_date: invoiceDate,
        bill_total: billTotal,
        source: scan ? "scan" : "manual",
        file_paths: scan?.file_paths ?? [],
        model_used: scan?.model_used ?? null,
        update_cost: updateCost,
        allow_duplicate: allowDuplicate,
        lines: saving.map((l) => ({
          item_id: l.item_id,
          qty: l.qty,
          rate: l.rate,
          supplier_code: l.supplier_code,
          code_key: l.code_key, // learn: what this supplier calls the item
          source: l.match === "manual" ? "manual" : l.item_id === l.ai_item_id ? "ai_correct" : "ai_edited",
        })),
      },
    });
    setBusy(false);
    if (error) {
      if (error.message.includes("DUPLICATE")) return setShowDupConfirm(true);
      return setErr(error.message);
    }
    onSaved({ id: Number(data), items: saving.length, units: saving.reduce((s, l) => s + l.qty, 0), total: linesTotal });
  }

  return (
    <div className="pb-48">
      <div className="card mx-4 space-y-2">
        {scan?.duplicate && (
          <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">⚠ A bill with this number from this supplier was already added. Check before saving.</p>
        )}
        <label className="block text-sm">Supplier *
          <input className="input mt-1" list="supplier-names" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Distributor name" />
          <datalist id="supplier-names">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm">Bill no.
            <input className="input mt-1" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </label>
          <label className="block text-sm">Date
            <input className="input mt-1" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </label>
        </div>
        <label className="block text-sm">Bill total ₹ (from the bill, to cross-check)
          <input className="input mt-1" inputMode="decimal" value={billTotal} onChange={(e) => setBillTotal(e.target.value)} />
        </label>
      </div>

      <ul className="mt-3 space-y-2 px-4">
        {lines.map((l) => {
          const item = l.item_id ? items.get(l.item_id) : undefined;
          const badge = MATCH_BADGE[l.match];
          return (
            <li key={l.key} className={`card ${l.checked ? "" : "opacity-70"}`}>
              <div className="flex gap-3">
                <input type="checkbox" className="mt-1 h-7 w-7 shrink-0 accent-emerald-700" checked={l.checked} disabled={!l.item_id}
                  onChange={(e) => update(l.key, { checked: e.target.checked })} aria-label="Add to stock" />
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="font-medium">
                    {item ? itemLabel(item) : l.item_id ? "Loading…" : "Not in your catalog"}
                    <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badge.cls}`}>{badge.text}</span>
                  </p>
                  {l.line_text && <p className="truncate text-xs text-slate-500">on bill: “{l.line_text}”</p>}
                  {item && <p className="text-xs text-slate-500">in stock now {item.qty}{l.checked ? ` → ${item.qty + l.qty}` : ""}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="stepper" aria-label="Less" onClick={() => update(l.key, { qtyText: undefined, qty: Math.max(1, l.qty - 1) })}>−</button>
                    <input className="input !min-h-12 w-16 !px-1 text-center font-semibold" inputMode="numeric" aria-label="Quantity"
                      value={l.qtyText ?? l.qty} onChange={(e) => update(l.key, { qtyText: e.target.value, qty: Number(e.target.value) || 0 })} />
                    <button className="stepper" aria-label="More" onClick={() => update(l.key, { qtyText: undefined, qty: l.qty + 1 })}>+</button>
                    <label className="ml-auto flex items-center gap-1 text-sm">rate ₹
                      <input className="input !min-h-10 w-20 !px-2" inputMode="decimal" value={l.rateText ?? l.rate ?? ""}
                        onChange={(e) => update(l.key, { rateText: e.target.value, rate: e.target.value === "" ? null : Number(e.target.value) || 0 })} />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {l.alternatives.filter((a) => a !== l.item_id).slice(0, 3).map((a) => {
                      const alt = items.get(a);
                      return alt ? (
                        <button key={a} className="rounded-lg border border-slate-300 px-2 py-1 text-xs active:bg-slate-100"
                          onClick={() => update(l.key, { item_id: a, checked: true, alternatives: l.item_id ? [l.item_id, ...l.alternatives.filter((x) => x !== a)] : l.alternatives.filter((x) => x !== a) })}>
                          ↔ {itemLabel(alt)}
                        </button>
                      ) : null;
                    })}
                    <button className="rounded-lg border border-slate-300 px-2 py-1 text-xs" onClick={() => setPicker({ lineKey: l.key })}>
                      <Icon name="search" size={14} className="inline" /> {l.item_id ? "Change part" : "Find part"}
                    </button>
                    {!l.item_id && (
                      <button className="rounded-lg border border-emerald-600 px-2 py-1 text-xs text-emerald-700" onClick={() => setCreating(l)}>
                        ＋ Create new item
                      </button>
                    )}
                    <button className="ml-auto rounded-lg px-2 py-1 text-xs text-red-600" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="px-4 pt-3">
        <button className="btn-secondary w-full" onClick={() => setPicker({ lineKey: null })}>＋ Add item</button>
      </div>

      {picker && (
        <div className="fixed inset-0 z-30 flex flex-col bg-white">
          <div className="flex items-center justify-between border-b p-4">
            <h2 className="font-semibold">{picker.lineKey ? "Choose the correct part" : "Add item"}</h2>
            <button className="btn-secondary !min-h-10" onClick={() => setPicker(null)}>Close</button>
          </div>
          <div className="flex-1 overflow-y-auto p-4"><ItemSearch autoFocus onPick={pick} /></div>
        </div>
      )}

      {creating && (
        <div className="fixed inset-0 z-30 flex items-end bg-black/40 lg:items-center lg:justify-center" onClick={() => setCreating(null)}>
          <div className="max-h-[92dvh] w-full space-y-3 overflow-y-auto rounded-t-3xl bg-white lg:max-w-2xl lg:rounded-3xl p-5 pb-8" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-semibold">New item from bill</h2>
            <p className="text-xs text-slate-500">“{creating.line_text}” · stock is added when you save the bill.</p>
            <ItemForm itemId={null} hideOpeningQty
              initial={{ description: creating.line_text, part_number: creating.supplier_code !== creating.line_text ? creating.supplier_code : "", cost_price: creating.rate != null ? String(creating.rate) : "" }}
              onCancel={() => setCreating(null)}
              onSaved={async (id) => {
                await loadItems([id]);
                update(creating.key, { item_id: id, checked: true, match: "manual" });
                setCreating(null);
              }} />
          </div>
        </div>
      )}

      {showDupConfirm && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6">
          <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5">
            <h2 className="font-semibold">Bill already added?</h2>
            <p className="text-sm">Bill <b>{invoiceNo}</b> from <b>{supplier}</b> was already saved. Saving again adds the stock twice.</p>
            <div className="flex gap-2">
              <button className="btn-secondary flex-1" onClick={() => setShowDupConfirm(false)}>Don&apos;t save</button>
              <button className="btn-danger flex-1" onClick={() => { setShowDupConfirm(false); save(true); }}>Save anyway</button>
            </div>
          </div>
        </div>
      )}

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 lg:left-(--sidebar-width) z-10 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <div className="mx-auto max-w-xl space-y-2">
          {mismatch && (
            <p className="text-xs text-amber-800">⚠ Items total {rupees(linesTotal)} ≠ bill total {rupees(billTotalNum)} (tax/discount, or a misread line?)</p>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} />
            Update buying (cost) prices from this bill&apos;s rates
          </label>
          {err && <p className="text-sm text-red-700">{err}</p>}
          <div className="flex items-center gap-2">
            <div className="flex-1 text-sm">
              <b>{saving.length}</b> item(s), <b>{saving.reduce((s, l) => s + l.qty, 0)}</b> pcs
              <span className="block text-xs text-slate-500">{rupees(linesTotal)}</span>
            </div>
            <button className="btn-secondary !min-h-11" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className="btn-primary !min-h-11" onClick={() => save()} disabled={busy || saving.length === 0}>
              {busy ? "Saving…" : "Add to stock"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { itemLabel, rupees } from "@/lib/format";
import { normPartNo, stockKey, type PurchaseLine } from "@/lib/matching/purchase";
import { buyingPrice } from "@/lib/payments";
import type { ItemInfo } from "./ItemSearch";

export type DraftLine = PurchaseLine & {
  rateText?: string; qtyText?: string; mrpText?: string; discountText?: string; edited: boolean;
};

const labels = {
  part_number: "Part no. match", description: "Name match", supplier_code: "Supplier match",
  ambiguous: "Choose part", ai: "Check match", none: "New part", manual: "Selected",
};
const cell = "input min-h-10 px-1.5 md:text-sm lg:min-h-9 lg:text-sm";
const numeric = cell + " text-right tabular-nums";

export function PurchaseTable({ lines, items, quantities, update, choose, remove, editing }: {
  editing?: boolean;
  lines: DraftLine[];
  items: Map<number, ItemInfo>;
  quantities: Map<string, number>;
  update: (key: string, patch: Partial<DraftLine>) => void;
  choose: (key: string) => void;
  remove: (key: string) => void;
}) {
  function editPrices(line: DraftLine, mrpText: string, discountText: string) {
    const cost = buyingPrice(mrpText, discountText);
    update(line.key, { mrpText, discountText, mrp: mrpText ? Number(mrpText) : null,
      discount_pct: discountText ? Number(discountText) : null, rateText: cost, rate: cost ? Number(cost) : null });
  }

  if (!lines.length) return <p className="card text-sm text-slate-600">No items yet. Add a part to start.</p>;

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm md:max-h-[65dvh] md:overflow-auto">
      <table aria-label="Supplier bill items" className="w-full text-sm max-md:block md:min-w-[680px] md:table-fixed">
        <thead className="sticky top-0 z-10 bg-slate-100 text-right text-xs text-slate-600 max-md:sr-only [&_th]:px-2 [&_th]:py-3">
          <tr>
            <th className="w-11 text-center">{editing ? "Keep" : "Add"}</th>
            <th className="text-left">Part name / number</th>
            <th className="w-16">Qty</th>
            <th className="w-23">MRP ₹</th>
            <th className="w-19">Disc. %</th>
            <th className="w-23">Rate ₹</th>
            <th className="w-26">Amount ₹</th>
          </tr>
        </thead>
        {lines.map((l, index) => {
          const row = index + 1;
          if (editing && l.history_id) return (
            <tbody key={l.key}><tr><td colSpan={7} className="border-t bg-slate-50 p-3 text-sm">
              #{row} {l.part_number} {l.description} · Qty {l.qty} · ₹{l.rate ?? 0} each · Stock item permanently deleted. Original line retained.
            </td></tr></tbody>
          );
          const item = l.item_id ? items.get(l.item_id) : undefined;
          const manual = !editing && l.match === "manual";
          const ambiguous = !l.item_id && l.match === "ambiguous";
          const added = quantities.get(stockKey(l)) ?? 0;
          const mrp = l.mrpText ?? String(l.mrp ?? "");
          const discount = l.discountText ?? String(l.discount_pct ?? "");
          const needsCheck = ambiguous || l.match === "ai";
          return (
            <tbody key={l.key} className={`border-t border-slate-200 focus-within:bg-emerald-50/40 max-md:block ${l.checked ? "" : "bg-slate-50 text-slate-600"}`}>
              <tr className="align-top max-md:grid max-md:grid-cols-4 max-md:gap-2 max-md:p-3 md:[&_td]:px-1 md:[&_td]:pt-2">
                <td className="text-center max-md:col-span-4">
                  <label className="flex items-center gap-1.5 md:flex-col">
                    <span className="text-xs text-slate-500">#{row}</span>
                    <input type="checkbox" className="size-5 accent-emerald-700" checked={l.checked} disabled={ambiguous}
                      onChange={e => update(l.key, { checked: e.target.checked })} aria-label={`Include line ${row}`} />
                    <span className="text-xs md:hidden">{l.checked ? "Include" : editing ? "Excluded" : "Skipped"}</span>
                  </label>
                </td>
                <td className="space-y-1.5 max-md:col-span-4">
                  {!manual && <>
                    <input className={cell + " font-medium"} value={l.description} placeholder="Part name" aria-label={`Part name, line ${row}`}
                      onChange={e => update(l.key, { description: e.target.value })} />
                    <div className="flex gap-1">
                      <input className={cell + " min-w-0"} value={l.part_number} placeholder="Part no." aria-label={`Part number, line ${row}`}
                        onChange={e => {
                          const part_number = e.target.value;
                          // A corrected number must not silently rename the previous match.
                          if (!editing && (l.item_id || ambiguous) && normPartNo(part_number) !== normPartNo(l.part_number)) {
                            update(l.key, { part_number, item_id: null, checked: false, match: "none",
                              alternatives: l.item_id ? [l.item_id, ...l.alternatives] : l.alternatives });
                          } else update(l.key, { part_number });
                        }} />
                      {!l.item_id && <input className={cell + " min-w-0"} value={l.brand} placeholder="Brand" aria-label={`Brand, line ${row}`}
                        onChange={e => update(l.key, { brand: e.target.value })} />}
                    </div>
                  </>}
                  {manual && item && <p className="font-medium">{itemLabel(item)}</p>}
                </td>
                <td>
                  <label><span className="text-xs md:hidden">Qty</span>
                    <input className={numeric} inputMode="numeric" aria-label={`Quantity, line ${row}`} value={l.qtyText ?? l.qty}
                      onChange={e => update(l.key, { qtyText: e.target.value, qty: Number(e.target.value) || 0 })} />
                  </label>
                </td>
                <td>
                  <label><span className="text-xs md:hidden">MRP ₹</span>
                    {manual ? <span className="block text-right">{item ? item.mrp : "—"}</span> :
                      <input className={numeric} inputMode="decimal" aria-label={`MRP, line ${row}`} value={mrp}
                        onChange={e => editPrices(l, e.target.value, discount)} />}
                  </label>
                </td>
                <td>
                  <label><span className="text-xs md:hidden">Disc. %</span>
                    {manual ? <span className="block text-right">—</span> :
                      <input className={numeric} inputMode="decimal" aria-label={`Discount %, line ${row}`} value={discount}
                        onChange={e => editPrices(l, mrp, e.target.value)} />}
                  </label>
                </td>
                <td>
                  <label><span className="text-xs md:hidden">Rate ₹</span>
                    <input className={numeric} inputMode="decimal" aria-label={`Buying rate, line ${row}`} value={l.rateText ?? l.rate ?? ""}
                      onChange={e => update(l.key, { rateText: e.target.value, rate: e.target.value ? Number(e.target.value) || 0 : null })} />
                  </label>
                </td>
                <td className="break-words text-right font-semibold tabular-nums max-md:col-span-4">
                  <span className="md:hidden">Amount </span>
                  <span className="inline-block md:pt-2 md:pr-1">{l.rate === null ? "—" : rupees(l.qty * l.rate)}</span>
                </td>
              </tr>
              <tr className="max-md:block">
                <td colSpan={7} className="px-3 pb-2 max-md:block md:pl-12">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 max-md:flex-col max-md:items-start">
                    <div className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className={needsCheck ? "badge-warning" : l.item_id ? "badge-success" : "badge-info"}>
                        {l.item_id && (l.match === "none" || l.match === "ambiguous") ? "Selected" : labels[l.match]}
                      </span>
                      {item && !manual && <p className="break-words font-medium">{itemLabel(item)} {item.part_number && `· ${item.part_number}`}</p>}
                      {l.item_id && !item && <p>Loading catalog part…</p>}
                      {item && <p className={item.qty + added < 0 ? "font-semibold text-red-700" : ""}>Stock {item.qty} → {item.qty + added} · Current MRP {rupees(item.mrp)}</p>}
                      {!l.item_id && !ambiguous && <p>{l.description.trim() && l.mrp !== null
                        ? `+${added} pcs on confirmation` : "Enter a name and MRP or find a part."}</p>}
                      {l.review_reason && <p className="font-semibold text-amber-800">Check original · {l.review_reason}</p>}
                      {l.line_text && <details><summary className="cursor-pointer text-slate-500">Scanned text</summary>
                        <p className="break-words">{l.line_text}</p></details>}
                      {l.alternatives.filter(id => id !== l.item_id).slice(0, 3).map(id => {
                        const alt = items.get(id);
                        return alt && <button key={id} className="block rounded border border-slate-300 px-2 py-1.5 text-left"
                          onClick={() => update(l.key, { item_id: id, checked: true, alternatives: [
                            ...(l.item_id ? [l.item_id] : []), ...l.alternatives.filter(a => a !== id)] })}>
                          Use {itemLabel(alt)} · {rupees(alt.mrp)}
                        </button>;
                      })}
                    </div>
                    <div className="flex items-center gap-3 text-xs font-semibold">
                      {!editing && l.match === "ai" && l.item_id && <button className="min-h-8 text-emerald-800"
                        onClick={() => update(l.key, { item_id: null, match: "none", checked: false,
                          alternatives: [l.item_id!, ...l.alternatives] })}>Separate part</button>}
                      <button className="min-h-8 text-emerald-800" onClick={() => choose(l.key)}>{l.item_id ? "Change part" : "Find part"}</button>
                      {!editing && <button className="min-h-8 text-red-700" onClick={() => remove(l.key)} aria-label={`Remove line ${row}`}>Remove</button>}
                    </div>
                  </div>
                </td>
              </tr>
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

import { validAmount } from "../validation";
// Pure helpers for the bulk stock editor (kept out of the page so they can be unit-tested).

export type BulkRow = {
  id: number; brand: string; description: string; part_number: string | null;
  mrp: number; qty: number; min_qty: number;
};
export type BulkEdit = { count?: string; add?: string; min?: string; price?: string };
export type BulkChange = { item_id: number; set_qty?: number; expected_qty?: number; add_qty?: number; min_qty?: number; mrp?: number };

/** Turn the edit map into RPC changes, skipping no-ops and collecting validation errors. */
export function buildChanges(edits: Map<number, BulkEdit>, byId: Map<number, BulkRow>) {
  const list: BulkChange[] = [];
  const errors: string[] = [];
  for (const [id, e] of edits) {
    const r = byId.get(id);
    if (!r) {
      errors.push(`Item ${id} is no longer available. Reload stock before saving.`);
      continue;
    }
    const name = `${r.brand} ${r.description}`;
    if (e.count != null && e.add != null) {
      errors.push(`${name}: enter either counted or received qty, not both`);
      continue;
    }
    if ([e.count, e.add, e.min].some(v => v != null && !validStockQty(v))) {
      errors.push(`${name}: enter a non-negative whole quantity within the stock limit`);
      continue;
    }
    const c: BulkChange = { item_id: id };
    if (e.count != null && Number(e.count) !== r.qty) { c.set_qty = Number(e.count); c.expected_qty = r.qty; }
    if (e.add != null && Number(e.add) > 0) c.add_qty = Number(e.add);
    if (e.min != null && Number(e.min) !== r.min_qty) c.min_qty = Number(e.min);
    if (e.price != null && e.price !== "") {
      const p = Number(e.price);
      if (!validAmount(e.price, false, 8)) {
        errors.push(`${name}: invalid price`);
        continue;
      }
      if (p !== r.mrp) c.mrp = p;
    }
    if (Object.keys(c).length > 1) list.push(c);
  }
  return { list, errors };
}

export function validStockQty(value: string) {
  return /^\d+$/.test(value) && Number(value) <= 2_147_483_647;
}

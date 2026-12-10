// Pure helpers for the bulk stock editor (kept out of the page so they can be unit-tested).

export type BulkRow = {
  id: number; brand: string; description: string; part_number: string | null;
  customer_price: number; qty: number; min_qty: number;
};
export type BulkEdit = { count?: string; add?: string; min?: string; price?: string };
export type BulkChange = { item_id: number; set_qty?: number; add_qty?: number; min_qty?: number; customer_price?: number };

/** Turn the edit map into RPC changes, skipping no-ops and collecting validation errors. */
export function buildChanges(edits: Map<number, BulkEdit>, byId: Map<number, BulkRow>) {
  const list: BulkChange[] = [];
  const errors: string[] = [];
  for (const [id, e] of edits) {
    const r = byId.get(id);
    if (!r) continue;
    const name = `${r.brand} ${r.description}`;
    if (e.count != null && e.add != null) {
      errors.push(`${name}: enter either counted or received qty, not both`);
      continue;
    }
    const c: BulkChange = { item_id: id };
    if (e.count != null && Number(e.count) !== r.qty) c.set_qty = Number(e.count);
    if (e.add != null && Number(e.add) > 0) c.add_qty = Number(e.add);
    if (e.min != null && Number(e.min) !== r.min_qty) c.min_qty = Number(e.min);
    if (e.price != null && e.price !== "") {
      const p = Number(e.price);
      if (!Number.isFinite(p) || p < 0) {
        errors.push(`${name}: invalid price`);
        continue;
      }
      if (p !== r.customer_price) c.customer_price = p;
    }
    if (Object.keys(c).length > 1) list.push(c);
  }
  return { list, errors };
}

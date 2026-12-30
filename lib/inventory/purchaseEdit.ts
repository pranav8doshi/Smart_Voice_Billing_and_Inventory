import { purchaseRow, stockKey, type PurchaseLine } from "@/lib/matching/purchase";

type SavedLine = {
  id: number; item_id: number | null; description: string; part_number: string | null;
  qty: number; rate: number | null; mrp: number | null; discount_pct: number | null;
  supplier_code: string | null; code_key: string | null; source: "manual" | "ai_correct" | "ai_edited";
};

export type Purchase = {
  id: number; revision: number; supplier_name: string; invoice_no: string | null; invoice_date: string | null;
  bill_total: number | null; total: number; source: string; created_at: string; cancelled_at: string | null;
  updated_cost: boolean; file_paths: string[]; purchase_items: SavedLine[];
};

export function savedLines(bill: Purchase): PurchaseLine[] {
  return bill.purchase_items.map(l => ({
    history_id: l.item_id === null ? l.id : undefined,
    key: String(l.id), item_id: l.item_id, description: l.description, part_number: l.part_number ?? "",
    qty: l.qty, rate: l.rate, mrp: l.mrp, discount_pct: l.discount_pct,
    supplier_code: l.supplier_code ?? "", code_key: l.code_key ?? "",
    brand: "", line_text: "", checked: true, alternatives: [], confidence: "high", match: "manual",
  }));
}

export function correctedRow(line: PurchaseLine, original: Purchase) {
  const old = original.purchase_items.find(l => String(l.id) === line.key);
  if (old?.item_id === null) return { history_id: old.id };
  const sameLabel = old && old.description === line.description.trim() && (old.part_number ?? "") === line.part_number.trim();
  const source = !old || old.source === "manual" ? "manual"
    : sameLabel && old.item_id === line.item_id && old.qty === line.qty && old.rate === line.rate &&
      old.mrp === line.mrp && old.discount_pct === line.discount_pct ? old.source : "ai_edited";
  const row = purchaseRow({ ...line, match: "none" }, source, true);
  if (sameLabel) {
    row.code_key = old.code_key ?? "";
    row.supplier_code = old.supplier_code ?? "";
  } else if (source === "manual") {
    row.code_key = row.supplier_code = "";
  }
  return row;
}

/** Include removed parts, even when the replacement has the same quantity. */
export function stockChanges(bill: Purchase, lines: PurchaseLine[]) {
  const changes = new Map<string, { line: PurchaseLine; delta: number }>();
  function add(line: PurchaseLine, qty: number) {
    const key = stockKey(line);
    changes.set(key, { line, delta: (changes.get(key)?.delta ?? 0) + qty });
  }
  for (const line of savedLines(bill)) if (line.item_id !== null) add(line, -line.qty);
  for (const line of lines) if (line.checked && !line.history_id) add(line, line.qty);
  return changes;
}

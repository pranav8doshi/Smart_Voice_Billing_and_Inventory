import { validAmount } from "./validation";

type BillLine = { item_id: number | null; qty: number; unit_price: number | null; rate?: number | null; disc?: string | null; rateText?: string; priceText?: string };

/** Different voice mentions can resolve to the same part, even at different prices. */
export function validateBillLines(lines: BillLine[], items: ReadonlyMap<number, { qty: number; mrp: number }>) {
  if (!lines.length) return "Select at least one item.";
  const totals = new Map<number, number>();
  for (const { item_id, qty, unit_price, rate, disc, rateText, priceText } of lines) {
    if (!item_id || !items.has(item_id)) return "Wait for item details to load or select the part again.";
    const item = items.get(item_id)!;
    if (!Number.isSafeInteger(qty) || qty <= 0) return "Quantities must be positive whole numbers.";
    if (disc && (!validAmount(disc) || Number(disc) > 100)) return "Discount must be between 0 and 100 percent.";
    if ([priceText ?? unit_price ?? item.mrp, rateText ?? rate ?? item.mrp].some(n => !validAmount(String(n), false, 8))) {
      return "Enter a valid non-negative price.";
    }
    const required = (totals.get(item_id) ?? 0) + qty;
    if (required > item.qty) return "Some items don't have enough stock. Check quantities across all lines.";
    totals.set(item_id, required);
  }
  return null;
}

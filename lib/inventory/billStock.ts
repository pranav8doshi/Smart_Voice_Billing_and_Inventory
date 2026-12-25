import { validAmount } from "@/lib/validation";
import { validStockQty } from "./bulk";

export function stockQuote(count: string, quantity: string, other: number, rate: number, discount: string) {
  if (!validStockQty(count) || !validStockQty(quantity) || Number(quantity) < 1) return null;
  if (discount && (!validAmount(discount) || Number(discount) > 100)) return null;
  const needed = other + Number(quantity);
  const price = Math.round(rate * (1 - Number(discount) / 100) * 100) / 100;
  return { needed, remaining: Number(count) - needed, price };
}

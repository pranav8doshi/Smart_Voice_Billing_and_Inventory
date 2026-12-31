import { validAmount } from "@/lib/validation";
import { discountedPrice } from "@/lib/payments";
import { validStockQty } from "./bulk";

export function stockQuote(count: string, quantity: string, other: number, rate: number, discount: string) {
  if (!validStockQty(count) || !validStockQty(quantity) || Number(quantity) < 1) return null;
  if (discount && (!validAmount(discount) || Number(discount) > 100)) return null;
  const needed = other + Number(quantity);
  const price = discountedPrice(rate, Number(discount));
  return { needed, remaining: Number(count) - needed, price };
}

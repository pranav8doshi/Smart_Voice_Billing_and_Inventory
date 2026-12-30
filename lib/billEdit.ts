import { buyingPrice } from "./payments";
import { validAmount } from "./validation";

export type Pricing = { mrp: string; discount: string; price: string };

export function discountFor(mrp: number, price: number) {
  return mrp > 0 && price < mrp ? Math.round((1 - price / mrp) * 10000) / 100 : 0;
}

export function editPricing(row: Pricing, field: keyof Pricing, value: string): Pricing {
  const next = { mrp: row.mrp, discount: row.discount, price: row.price, [field]: value };
  if (field === "price") {
    next.discount = validAmount(value, false, 8) ? String(discountFor(Number(row.mrp), Number(value))) : "";
  } else {
    next.price = buyingPrice(next.mrp, next.discount);
  }
  return next;
}

// A manually entered net price can require more than two discount decimals.
// Keep that price exact and derive the displayed percentage when reopening.
export function savedDiscount(row: Pricing) {
  const net = buyingPrice(row.mrp, row.discount);
  return net && Number(net) === Number(row.price) ? Number(row.discount) : null;
}

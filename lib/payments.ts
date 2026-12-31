import { validAmount } from "./validation";

const paise = (value: number) => Math.round(value * 100);

// Use integer paise and hundredths of a percent until the final rounding.
export function discountedPrice(rate: number, discount: number) {
  return Math.round(paise(rate) * (10000 - paise(discount)) / 10000) / 100;
}

export function buyingPrice(mrp: string, discount: string) {
  if (!validAmount(mrp, false, 8) || (discount && !validAmount(discount)) || Number(discount) > 100) return "";
  return discountedPrice(Number(mrp), Number(discount)).toFixed(2);
}

export function customerNameKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

// An explicit selection is authoritative even when the legacy phone is incomplete.
// Free typing can only look up a customer by a validated mobile number.
export function customerLookupKey(id: number | null, mobile: string) {
  if (id !== null) return { column: "id", value: id } as const;
  return /^\d{10}$/.test(mobile) ? { column: "customer_key", value: "p:" + mobile } as const : null;
}

export function paymentSummary(previous: number, current: number, override: string | null) {
  const payable = paise(previous) + paise(current);
  const received = override ?? "0";
  const balanceAfter = validAmount(received) ? (payable - paise(Number(received))) / 100 : null;
  return { payable: payable / 100, received, balanceAfter };
}

export function balanceLabel(amount: number) {
  return amount < 0 ? "Advance Balance" : amount > 0 ? "Balance Due" : "Paid in Full";
}

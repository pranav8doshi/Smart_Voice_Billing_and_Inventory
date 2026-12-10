const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

export function rupees(n: number | string | null | undefined): string {
  return inr.format(Number(n ?? 0));
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

/** Stock text on billing screens (everyone sees the available quantity; only the owner can change it). */
export function stockLabel(qty: number): string {
  return qty <= 0 ? "Out of stock" : `${qty} in stock`;
}

export function itemLabel(i: { brand: string; description: string; vehicle_models?: string[] }): string {
  const models = i.vehicle_models?.filter((m) => m !== "ALL").join("/");
  return `${i.brand} ${i.description}${models ? ` · ${models}` : ""}`;
}

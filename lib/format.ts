const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

export function rupees(n: number | string | null | undefined): string {
  return inr.format(Number(n ?? 0));
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function below1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? " " + ONES[r % 10] : ""}`;
  return [h ? `${ONES[h]} Hundred` : "", rest].filter(Boolean).join(" ");
}

/** 5367.5 → "Rupees Five Thousand Three Hundred Sixty Seven and Fifty Paise Only" (Indian lakh/crore system). */
export function rupeesInWords(amount: number): string {
  const total = Math.round(Math.abs(amount) * 100);
  let n = Math.floor(total / 100);
  const paise = total % 100;
  if (n === 0 && paise === 0) return "Rupees Zero Only";
  const parts: string[] = [];
  for (const [size, name] of [[10_000_000, "Crore"], [100_000, "Lakh"], [1000, "Thousand"]] as const) {
    if (n >= size) {
      parts.push(`${below1000(Math.floor(n / size))} ${name}`);
      n %= size;
    }
  }
  if (n) parts.push(below1000(n));
  const words = parts.length ? `Rupees ${parts.join(" ")}` : "Rupees Zero";
  return `${words}${paise ? ` and ${below1000(paise)} Paise` : ""} Only`;
}

const timeZone = "Asia/Kolkata";
const shopDay = new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
const shopTime = new Intl.DateTimeFormat("en-IN", { timeZone, timeStyle: "short" });

/** Display calendar dates unchanged and timestamps in the shop's time zone. */
export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const display = value.split("-").reverse().join("/");
    return isoDate(display) ? display : "";
  }
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? shopDay.format(d) : "";
}

/** Convert DD/MM/YYYY for the database, rejecting impossible calendar dates. */
export function isoDate(display: string) {
  if (!/^\d{2}\/\d{2}\/[1-9]\d{3}$/.test(display)) return "";
  const iso = display.split("/").reverse().join("-");
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(iso) ? iso : "";
}

export function dateTime(iso: string): string {
  const date = formatDate(iso);
  return date ? date + ", " + shopTime.format(new Date(iso)) : "";
}

/** Stock text on billing screens (everyone sees the available quantity; only the owner can change it). */
export function stockLabel(qty: number): string {
  return qty <= 0 ? "Out of stock" : `${qty} in stock`;
}

export function itemLabel(i: { brand: string; description: string; vehicle_models?: string[] }): string {
  const models = i.vehicle_models?.filter((m) => m !== "ALL").join("/");
  return `${i.brand} ${i.description}${models ? ` · ${models}` : ""}`;
}

/** Some stock rows differ only by supplier part number or MRP. */
export function voiceOptionLabel(item: Parameters<typeof itemLabel>[0] & { part_number: string | null; mrp: number }) {
  return [itemLabel(item), item.part_number, rupees(item.mrp)].filter(Boolean).join(" \u00b7 ");
}

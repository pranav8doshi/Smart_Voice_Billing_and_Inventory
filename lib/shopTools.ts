import { supabaseBrowser } from "./supabase/browser";
import type { ItemInfo } from "@/components/ItemSearch";

export type Stock = ItemInfo & { barcode: string | null; rack_location: string | null };
export type Plan = { id: number; name: string; part: string; rack: string; age: number; last: string | null; sold: number; min: number; qty: number; cost: number | null };
export type Flow = { method: string; bills: number; sales: number; collections: number; payouts: number; receipts: number };
export type Price = { day: string; supplier: string; invoice: string; rate: number | null; qty: number };

export async function tool<T>(task: string, args: object = {}): Promise<T> {
  const { data, error } = await supabaseBrowser().rpc("shop_tools", { task, args });
  if (error) throw new Error(error.message || "Connection lost. Please retry.");
  return data as T;
}

export function stockScanningEnabled() {
  return process.env.NEXT_PUBLIC_STOCK_SCANNING === "true";
}

export function findStock(rows: Stock[], term: string) {
  const q = term.trim().toLowerCase();
  const scanning = stockScanningEnabled();
  const exact = scanning && q && rows.find(r => r.barcode === term.trim());
  if (exact) return [exact];
  const tokens = q.split(/\s+/);
  return rows.filter(r => {
    const text = [r.brand,r.description,r.part_number,r.rack_location,scanning?r.barcode:null,r.id,...(r.vehicle_models ?? [])].join(" ").toLowerCase();
    return tokens.every(t => text.includes(t));
  });
}

export function orderQty(r: Plan, days: number) {
  return Math.max(0, Math.max(r.min, Math.ceil(r.sold * days / 30)) - r.qty);
}

export function latestRates(prices: Price[]) {
  const map = new Map<string, Price>();
  for (const p of prices) {
    const key = p.supplier.trim().toLowerCase().replace(/\s+/g," ");
    if (p.rate != null && (!map.has(key) || map.get(key)!.day < p.day)) map.set(key, p);
  }
  return [...map.values()].sort((a,b) => a.rate! - b.rate!);
}

export function net(f: Flow) {
  return (Math.round(f.receipts*100) + Math.round(f.collections*100) - Math.round(f.payouts*100))/100;
}

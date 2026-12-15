"use client";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { ItemRecord } from "@/lib/inventory/excel";
import { allItems } from "./pages";

/** Owner: every item with all columns (cost / mechanic price come via the owner-only RPC). */
export async function loadAllItems(): Promise<ItemRecord[]> {
  const data = await allItems<Record<string, unknown> & { id: number }>((after, size) =>
    supabaseBrowser().rpc("owner_items").gt("id", after).order("id").limit(size));
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id), brand: String(r.brand), part_number: (r.part_number as string) ?? null,
    vehicle_models: (r.vehicle_models as string[]) ?? [], description: String(r.description),
    category: (r.category as string) ?? null, qty: Number(r.qty), min_qty: Number(r.min_qty),
    mrp: Number(r.mrp ?? 0), cost_price: num(r.cost_price),
    discount_pct: num(r.discount_pct),
    rack_location: (r.rack_location as string) ?? null, keywords: (r.keywords as string) ?? "", active: Boolean(r.active),
  }));
}

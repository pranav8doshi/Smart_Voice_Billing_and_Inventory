"use client";
// Suggestions for the item search when the box is empty (it is never left blank):
//  * past search words on this device (tap to search again)
//  * recently picked parts on this device → else parts on recent bills → else parts in stock
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { ItemInfo } from "@/components/ItemSearch";

const ITEMS_KEY = "shop.recentItems";
const SEARCH_KEY = "shop.recentSearches";

export function clearRecentItems() {
  try {
    localStorage.removeItem(ITEMS_KEY);
    localStorage.removeItem(SEARCH_KEY);
  } catch {
    // A blocked storage API should never prevent logout.
  }
}
const MAX_ITEMS = 15;
const MAX_SEARCHES = 10;
const COLS = "id, brand, description, vehicle_models, part_number, mrp, qty, min_qty";

function read<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable (private mode): suggestions are just a convenience
  }
}

export function rememberItem(id: number) {
  write(ITEMS_KEY, [id, ...read<number>(ITEMS_KEY).filter((x) => x !== id)].slice(0, MAX_ITEMS));
}

/** Remember a search that led to a part being added. */
export function rememberSearch(text: string) {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length < 2) return;
  write(SEARCH_KEY, [t, ...read<string>(SEARCH_KEY).filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX_SEARCHES));
}

export function recentSearches(): string[] {
  return read<string>(SEARCH_KEY);
}

const asInfo = (r: Record<string, unknown>): ItemInfo =>
  ({ ...(r as ItemInfo), id: Number(r.id), mrp: Number(r.mrp), qty: Number(r.qty) });

/** Suggested parts with current stock and price. `label` says where they came from. */
export async function loadRecentItems(): Promise<{ label: string; items: ItemInfo[] }> {
  const sb = supabaseBrowser();
  const byIds = async (ids: number[]) => {
    if (ids.length === 0) return [];
    const { data } = await sb.from("items").select(COLS).in("id", ids);
    const map = new Map((data ?? []).map((r) => [Number(r.id), asInfo(r)]));
    return ids.map((id) => map.get(id)).filter((x): x is ItemInfo => !!x);
  };

  // 1. Picked on this device
  const mine = await byIds(read<number>(ITEMS_KEY));
  if (mine.length) return { label: "Recently added", items: mine };

  // 2. Parts on the latest bills this login can see
  const { data: lines } = await sb.from("bill_items").select("item_id").order("id", { ascending: false }).limit(60);
  const billed = await byIds(Array.from(new Set((lines ?? []).map((r) => Number(r.item_id)))).slice(0, MAX_ITEMS));
  if (billed.length) return { label: "From recent bills", items: billed };

  // 3. Parts in stock (new shop with no bills yet)
  const { data: stock } = await sb.from("items").select(COLS).gt("qty", 0)
    .order("updated_at", { ascending: false }).limit(MAX_ITEMS);
  return { label: "Parts in stock", items: (stock ?? []).map(asInfo) };
}

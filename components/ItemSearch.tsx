"use client";
import { useSearch } from "@/lib/useSearch";
import { Icon } from "@/components/Icon";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { searchCatalog } from "@/lib/catalogSearch";
import { itemLabel, rupees, stockLabel } from "@/lib/format";
import { normalizeText } from "@/lib/text/normalize";
import { loadRecentItems, recentSearches, rememberItem, rememberSearch } from "@/lib/recentItems";

export type ItemInfo = {
  id: number;
  brand: string;
  description: string;
  vehicle_models: string[];
  part_number: string | null;
  mrp: number; // selling price
  qty: number;
  min_qty?: number;
};

/**
 * Fuzzy catalog search (brand / part / model / part number, Hinglish or Devanagari).
 * With an empty box it shows past searches (tap to search again) and suggested parts — never blank.
 */
export function ItemSearch({
  onPick,
  onStock,
  autoFocus,
  placeholder = "Search part, company, model, part no…",
}: {
  onPick: (item: ItemInfo) => void;
  onStock?: (query: string, item?: ItemInfo) => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const { rows: results, loading, error, searching } = useItemSearch(q);
  const [suggested, setSuggested] = useState<{ label: string; items: ItemInfo[] } | null>(null);
  const [searches] = useState<string[]>(() => (typeof window === "undefined" ? [] : recentSearches()));


  useEffect(() => {
    let alive = true;
    loadRecentItems().then((r) => alive && setSuggested(r));
    return () => {
      alive = false;
    };
  }, []);

  const list = searching ? results : suggested?.items ?? [];

  function pick(r: ItemInfo) {
    rememberItem(r.id);
    if (searching) rememberSearch(q);
    onPick(r);
    setQ("");
  }

  return (
    <div>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder}
        autoFocus={autoFocus} inputMode="search" />
      {loading && <p className="px-2 py-2 text-sm text-slate-400">Searching…</p>}

      {!searching && searches.length > 0 && (
        <div className="pt-3">
          <p className="px-1 pb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">Past searches</p>
          <div className="flex flex-wrap gap-2">
            {searches.map((s) => (
              <button key={s} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm active:bg-slate-100"
                onClick={() => setQ(s)}>
                <Icon name="search" size={14} className="inline text-slate-400" /> {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {!searching && (
        <p className="px-1 pt-4 text-xs font-semibold tracking-wide text-slate-500 uppercase">
          {suggested === null ? "Loading…" : suggested.items.length ? suggested.label : "No parts yet — add items in Stock"}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {searching && !error && !loading && results.length === 0 && (
        <p className="px-1 pt-3 text-sm text-slate-500">No parts found for “{q.trim()}”.</p>
      )}
      {onStock && <button className="btn-secondary mt-3 w-full" onClick={() => onStock(q.trim())}>+ Add new item &amp; stock</button>}
      <ul className="mt-2 divide-y divide-slate-100">
        {list.map((r) => (
          <li key={r.id}>
            <button className="flex w-full items-center justify-between gap-3 py-3 text-left active:bg-slate-50"
              onClick={() => pick(r)}>
              <span>
                <span className="block font-medium">{itemLabel(r)}</span>
                <span className="text-xs text-slate-500">{r.part_number ?? ""}</span>
              </span>
              <span className="shrink-0 text-right text-sm">
                <span className="block font-semibold">{rupees(r.mrp)}</span>
                <span className={r.qty > 0 ? "text-slate-500" : "text-red-600"}>
                  {stockLabel(r.qty)}
                </span>
              </span>
            </button>
            {onStock && r.qty <= 0 && <button className="mb-2 px-2 text-sm font-semibold text-emerald-800 underline"
              onClick={() => onStock(q, r)}>Update stock &amp; add to bill</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function toItemInfo(r: ItemInfo): ItemInfo {
  return { ...r, id: Number(r.id), mrp: Number(r.mrp), qty: Number(r.qty) };
}


async function fetchItems(query: string, signal: AbortSignal) {
  const sb = supabaseBrowser();
  const { data, error } = await searchCatalog(sb, query, signal);
  if (error) throw error;
  const list = ((data ?? []) as ItemInfo[]).map(toItemInfo);
  if (list.some(item => !Number.isFinite(item.mrp))) throw new Error("Missing MRP. Check the item in Stock.");
  return list;
}

export function useItemSearch(text: string, open = true) {
  const query = normalizeText(text);
  const searching = query.length >= 2;
  const result = useSearch(open && searching ? query : null, fetchItems);
  const code = text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const exact = (item: ItemInfo) => Number((item.part_number ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === code);
  const rows = code ? [...result.rows].sort((a, b) => exact(b) - exact(a)) : result.rows;
  return { ...result, rows, searching };
}

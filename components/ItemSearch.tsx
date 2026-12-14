"use client";
import { Icon } from "@/components/Icon";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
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
  autoFocus,
  placeholder = "Search part, company, model, part no…",
}: {
  onPick: (item: ItemInfo) => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ItemInfo[]>([]);
  const [suggested, setSuggested] = useState<{ label: string; items: ItemInfo[] } | null>(null);
  const [searches] = useState<string[]>(() => (typeof window === "undefined" ? [] : recentSearches()));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    loadRecentItems().then((r) => alive && setSuggested(r));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const query = normalizeText(q);
    if (query.length < 2) return;
    const t = window.setTimeout(async () => {
      setLoading(true);
      const { data } = await supabaseBrowser().rpc("search_items", { q: query, lim: 15 });
      setResults(((data ?? []) as ItemInfo[]).map(toItemInfo));
      setLoading(false);
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const searching = normalizeText(q).length >= 2;
  const list = searching ? results : suggested?.items ?? [];

  function pick(r: ItemInfo) {
    rememberItem(r.id);
    if (searching) rememberSearch(q);
    onPick(r);
    setQ("");
    setResults([]);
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
      {searching && !loading && results.length === 0 && (
        <p className="px-1 pt-3 text-sm text-slate-500">No parts found for “{q.trim()}”.</p>
      )}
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
          </li>
        ))}
      </ul>
    </div>
  );
}

export function toItemInfo(r: ItemInfo): ItemInfo {
  return { ...r, id: Number(r.id), mrp: Number(r.mrp), qty: Number(r.qty) };
}

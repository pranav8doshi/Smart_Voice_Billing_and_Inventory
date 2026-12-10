"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { itemLabel, rupees, stockLabel } from "@/lib/format";
import { normalizeText } from "@/lib/text/normalize";

export type ItemInfo = {
  id: number;
  brand: string;
  description: string;
  vehicle_models: string[];
  part_number: string | null;
  customer_price: number;
  qty: number;
  min_qty?: number;
  mrp?: number | null;
};

/** Fuzzy catalog search (brand / part / model / part number, Hinglish or Devanagari). */
export function ItemSearch({
  onPick,
  autoFocus,
  placeholder = "Search part, brand, model, part no…",
}: {
  onPick: (item: ItemInfo) => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ItemInfo[]>([]);
  const [loading, setLoading] = useState(false);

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

  return (
    <div>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder}
        autoFocus={autoFocus} inputMode="search" />
      {loading && <p className="px-2 py-2 text-sm text-slate-400">Searching…</p>}
      <ul className="mt-2 divide-y divide-slate-100">
        {(normalizeText(q).length >= 2 ? results : []).map((r) => (
          <li key={r.id}>
            <button className="flex w-full items-center justify-between gap-3 py-3 text-left active:bg-slate-50"
              onClick={() => {
                onPick(r);
                setQ("");
                setResults([]);
              }}>
              <span>
                <span className="block font-medium">{itemLabel(r)}</span>
                <span className="text-xs text-slate-500">{r.part_number ?? ""}</span>
              </span>
              <span className="shrink-0 text-right text-sm">
                <span className="block font-semibold">{rupees(r.customer_price)}</span>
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
  return { ...r, id: Number(r.id), customer_price: Number(r.customer_price), qty: Number(r.qty) };
}

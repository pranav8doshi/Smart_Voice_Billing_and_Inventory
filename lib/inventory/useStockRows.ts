"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { allItems } from "./pages";

export function useStockRows(reload: number, includeRetired = false) {
  const [result, setResult] = useState<{ rows: StockRow[] | null; failed: boolean }>({ rows: null, failed: false });
  useEffect(() => {
    const controller = new AbortController();
    allItems((after, size) => {
      const query = supabaseBrowser().from("items")
        .select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty, search_text, active")
        .gt("id", after).order("id").limit(size);
      if (!includeRetired) query.eq("active", true);
      return query.abortSignal(controller.signal);
    }).then(data => {
      if (controller.signal.aborted) return;
      const rows = data.map(r => ({ ...r, id: Number(r.id), mrp: Number(r.mrp) }));
      rows.sort((a, b) => a.brand.localeCompare(b.brand) || a.description.localeCompare(b.description));
      setResult({ rows, failed: false });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ rows: null, failed: true });
    });
    return () => controller.abort();
  }, [includeRetired, reload]);
  return result;
}

export type StockRow = {
  id: number; brand: string; description: string; vehicle_models: string[]; part_number: string | null;
  mrp: number; qty: number; min_qty: number; search_text: string; active: boolean;
};

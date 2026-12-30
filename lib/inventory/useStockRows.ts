"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { allItems } from "./pages";

export function useStockRows(reload: number) {
  const [result, setResult] = useState<{ rows: StockRow[] | null; failed: boolean }>({ rows: null, failed: false });
  useEffect(() => {
    const controller = new AbortController();
    allItems((after, size) => {
      const query = supabaseBrowser().from("items")
        .select("id, brand, description, vehicle_models, part_number, mrp, qty, min_qty, search_text")
        .gt("id", after).order("id").limit(size);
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
  }, [reload]);
  function removeRow(id: number) {
    setResult(prev => prev.rows ? { ...prev, rows: prev.rows.filter(row => row.id !== id) } : prev);
  }
  return { ...result, removeRow };
}

export type StockRow = {
  id: number; brand: string; description: string; vehicle_models: string[]; part_number: string | null;
  mrp: number; qty: number; min_qty: number; search_text: string;
};

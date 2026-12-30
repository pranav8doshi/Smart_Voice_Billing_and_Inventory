"use client";

import { itemLabel } from "@/lib/format";
import { Icon } from "./Icon";
import { supabaseBrowser } from "@/lib/supabase/browser";

type Item = {
  id: number; brand: string; description: string; part_number: string | null;
  vehicle_models: string[]; qty: number;
};

export function StockItemAction({ item, compact, iconOnly, disabled, setBusy, onError, onSaved }: {
  item: Item; compact?: boolean; iconOnly?: boolean; disabled: boolean; setBusy: (busy: boolean) => void;
  onError: (message: string) => void; onSaved: () => void;
}) {
  const label = [itemLabel(item), item.part_number, "#" + item.id].filter(Boolean).join(" · ");
  async function changeStatus() {
    if (!window.confirm(`Permanently delete ${label}?\n\nThis removes the item and all ${item.qty} remaining units from stock. Past bills and purchases stay on record. This cannot be undone.`)) return;
    setBusy(true);
    try {
      const { error } = await supabaseBrowser().rpc("delete_stock_item", {
        target: item.id, expected_qty: item.qty, expected_name: item.description,
        expected_brand: item.brand, expected_part: item.part_number,
      });
      if (error) return onError(error.message);
      onSaved();
    } catch {
      onError("Could not confirm the change. Reload stock to check.");
    } finally {
      setBusy(false);
    }
  }
  return <button type="button" disabled={disabled} onClick={changeStatus} aria-label={"Delete " + label} title="Permanently delete item"
    className={`font-semibold disabled:opacity-40 ${compact ? "mx-auto grid h-7 w-9 place-items-center rounded" :
      iconOnly ? "grid size-11 shrink-0 place-items-center rounded-xl border" : "min-h-11 w-full rounded-xl border text-sm"}
      border-red-200 text-red-700 hover:bg-red-50`}>
    {compact || iconOnly ? <Icon name="trash" size={compact ? 16 : 19} /> : "Delete item"}
  </button>;
}

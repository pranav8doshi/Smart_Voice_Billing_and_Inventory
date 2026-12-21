import type { stockChanges } from "@/lib/inventory/purchaseEdit";
import { itemLabel } from "@/lib/format";
import type { ItemInfo } from "./ItemSearch";

export function PurchaseChanges({ changes, items }: {
  changes: ReturnType<typeof stockChanges>;
  items?: Map<number, ItemInfo>;
}) {
  const rows = [...changes].filter(([, change]) => change.delta !== 0);
  if (!rows.length) return <p className="text-sm">Stock quantities will stay the same.</p>;
  return (
    <ul className="max-h-[35dvh] divide-y divide-slate-200 overflow-auto rounded-lg bg-slate-50 px-3 text-sm">
      {rows.map(([key, { line, delta }]) => {
        const item = line.item_id ? items?.get(line.item_id) : undefined;
        const part = item?.part_number || line.part_number;
        return (
          <li key={key} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 break-words">{item ? itemLabel(item) : line.description}
              {part && <span className="block text-xs text-slate-500">{part}</span>}
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <b className={delta > 0 ? "text-emerald-800" : "text-red-700"}>{delta > 0 && "+"}{delta} pcs</b>
              {item && <span className="block text-xs">{item.qty} → {item.qty + delta}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

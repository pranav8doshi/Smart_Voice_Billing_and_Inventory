"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useItemSearch, type ItemInfo } from "@/components/ItemSearch";
import { loadRecentItems, rememberItem, rememberSearch } from "@/lib/recentItems";

export const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const field = "min-w-0 h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px] outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100";
export const label = "w-14 shrink-0 text-xs font-medium text-slate-600";
export const cellIn = "h-7 w-full rounded border border-transparent bg-transparent px-0 text-right text-[13px] outline-none hover:border-slate-300 focus:border-emerald-600 focus:bg-white";
const th = "border-b border-r border-slate-300 bg-slate-100 px-1.5 py-1.5 text-xs font-semibold text-slate-600 last:border-r-0";
export const td = "border-b border-r border-slate-200 px-1.5 py-0.5 align-middle [overflow-wrap:anywhere] last:border-r-0";


/** Focus a cell input of a line by data attribute (qty / rate / disc / net). */
export function focusCell(lineKey: string, cell: "qty" | "rate" | "disc" | "net") {
  window.setTimeout(() => {
    const el = document.querySelector<HTMLInputElement>(`[data-line="${lineKey}"][data-cell="${cell}"]`);
    el?.focus();
    el?.select();
  }, 30);
}

export function focusEntry() {
  window.setTimeout(() => document.getElementById("bill-item-entry")?.focus(), 30);
}

export function BillHead({ editable }: { editable: boolean }) {
  return (
    <thead className="sticky top-0 z-10">
      <tr>
        <th className={`${th} w-[3.5%] text-center`}>#</th>
        <th className={`${th} w-[14%] text-left`}>Part Number</th>
        <th className={`${th} text-left`}>Part Name</th>
        <th className={`${th} w-[10%] text-left`}>Company</th>
        <th className={`${th} w-[6%] text-right`}>Stock</th>
        <th className={`${th} w-[6%] text-right`}>Qty</th>
        <th className={`${th} w-[9%] text-right`}>Rate</th>
        <th className={`${th} w-[7%] text-right`}>Disc %</th>
        <th className={`${th} w-[9.5%] text-right`}>Net Rate</th>
        <th className={`${th} w-[11%] text-right`}>Amount</th>
        {editable && (
          <th scope="col" aria-label="Remove item" className={th + " w-9 text-center"}>
            <Icon name="trash" size={14} className="mx-auto" />
          </th>
        )}
      </tr>
    </thead>
  );
}

/**
 * The green entry row: type a part code or name; ↑/↓ to choose, Enter to add.
 * An exact part-code match is first, so typing the code + Enter adds it straight away.
 */
export function ItemEntry({ td, onPick, onStock }: { td: string; onStock?: (query: string, item?: ItemInfo) => void; onPick: (item: ItemInfo) => void }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<{ label: string; items: ItemInfo[] }>({ label: "", items: [] });
  const highlighted = useRef<HTMLTableRowElement>(null);

  const { rows, searching, error } = useItemSearch(q, open);
  const shown = !open ? [] : searching ? rows : q.trim() === "" ? recent.items : [];

  function choose(it: ItemInfo | undefined) {
    if (!it) return;
    rememberItem(it.id);
    if (q.trim()) rememberSearch(q);
    onPick(it);
    setQ("");
    setOpen(false);
  }

  const activeId = shown[active]?.id;
  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, active]);

  // Reuse the invoice table so suggestions and billed items share every column and scrollbar.
  const cell = td + " !py-1.5";
  return (
    <>
      <tr className="sticky top-7 z-[5] bg-emerald-50">
        <td className={td + " text-center text-slate-400"}>▸</td>
        <td className={td} colSpan={10}>
          <div className="flex items-center gap-2">
          <input id="bill-item-entry" autoComplete="off" aria-label="Search parts" enterKeyHint="search"
            className="h-8 w-full rounded border border-emerald-400 bg-white px-2 text-[13px] outline-none focus:ring-2 focus:ring-emerald-200"
            placeholder="Search part number, name, company or model"
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
            onFocus={() => {
              setOpen(true);
              setActive(0);
              loadRecentItems().then(setRecent);
            }}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, Math.max(0, shown.length - 1))); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); choose(shown[active]); }
              else if (e.key === "Escape") { setOpen(false); setQ(""); }
            }} />
          {onStock && <button className="shrink-0 rounded bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"
            onClick={() => onStock(q.trim())}>+ Add new item &amp; stock</button>}
          </div>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        </td>
      </tr>
      {shown.length > 0 && !q.trim() && (
        <tr><td colSpan={11} className="px-3 py-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{recent.label}</td></tr>
      )}
      {shown.map((r, i) => {
        const models = r.vehicle_models.filter(m => m !== "ALL");
        const rate = money(Number(r.mrp ?? 0));
        return (
          <tr key={r.id} ref={i === active ? highlighted : null}
            className={"cursor-pointer scroll-mt-20 " + (i === active ? "bg-emerald-100" : "hover:bg-slate-50")}
            onMouseDown={e => e.preventDefault()}
            onClick={() => choose(r)}
            onMouseMove={() => setActive(i)}>
            <td className={cell + " text-center text-xs text-slate-400"}>{i + 1}</td>
            <td className={cell + " font-mono text-xs"}>{r.part_number}</td>
            <td className={cell + " uppercase"}>{r.description}{models.length ? " · " + models.join("/") : ""}</td>
            <td className={cell + " text-xs uppercase text-slate-500"}>{r.brand}</td>
            <td className={cell + " text-right " + (r.qty > 0 ? "text-slate-600" : "font-semibold text-red-600")}>{r.qty > 0 ? r.qty : onStock ? <button className="underline"
              onClick={e => { e.stopPropagation(); onStock(q, r); }}>Add stock</button> : "Out"}</td>
            <td className={cell} />
            <td className={cell + " text-right"}>{rate}</td>
            <td className={cell + " text-right text-slate-500"}>—</td>
            <td className={cell + " text-right font-semibold"}>{rate}</td>
            <td className={cell} />
            <td className={cell} />
          </tr>
        );
      })}
    </>
  );
}

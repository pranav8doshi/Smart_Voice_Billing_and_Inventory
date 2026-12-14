"use client";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

export type CustomerOption = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
};

type Props = {
  value: string;
  selectedCustomerId: number | null;
  placeholder?: string;
  className?: string;
  inputMode?: "text" | "tel" | "numeric";
  disabled?: boolean;
  onChangeName: (value: string) => void;
  onSelectCustomer: (customer: CustomerOption) => void;
  onClearCustomer?: () => void;
};

const money = (n: number) =>
  Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Customer name input with live search by name or mobile number from the `customers` table. */
export function CustomerSearchField({
  value,
  selectedCustomerId,
  placeholder,
  className = "",
  inputMode,
  disabled = false,
  onChangeName,
  onSelectCustomer,
  onClearCustomer,
}: Props) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<CustomerOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [hi, setHi] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  useEffect(() => {
    if (!open || disabled) return;
    let alive = true;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      const term = value.trim().replace(/[,()%]/g, " ").trim();
      const digits = term.replace(/\D/g, "");
      let query = supabaseBrowser()
        .from("customers")
        .select("id, name, phone, address, balance")
        .order("updated_at", { ascending: false })
        .limit(8);
      if (term) {
        const filters = [`name.ilike.%${term}%`, `phone.ilike.%${term}%`];
        if (digits.length >= 3) filters.push(`customer_key.ilike.%${digits}%`);
        query = query.or(filters.join(","));
      }
      const { data } = await query;
      if (!alive) return;
      const list = (data ?? []).map((r) => ({
        id: Number(r.id),
        name: String(r.name ?? ""),
        phone: r.phone ? String(r.phone) : null,
        address: r.address ? String(r.address) : null,
        balance: Number(r.balance ?? 0),
      }));
      setRows(list);
      setHi(0);
      setLoading(false);
    }, 150);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, value, disabled]);

  function pick(c: CustomerOption) {
    onSelectCustomer(c);
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="relative w-full">
      <div className="relative flex items-center">
        <input
          className={`${className} ${selectedCustomerId && onClearCustomer ? "pr-7" : ""}`}
          value={value}
          inputMode={inputMode}
          disabled={disabled}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChangeName(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!open) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
              }
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHi((i) => Math.min(i + 1, Math.max(0, rows.length - 1)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setHi((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && rows[hi]) {
              e.preventDefault();
              pick(rows[hi]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {selectedCustomerId != null && onClearCustomer && !disabled && (
          <button
            type="button"
            title="Clear selected customer"
            className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            onMouseDown={(e) => {
              e.preventDefault();
              onClearCustomer();
              setOpen(true);
            }}
          >
            ✕
          </button>
        )}
      </div>

      {open && !disabled && (loading || rows.length > 0) && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-300 bg-white shadow-lg"
        >
          {loading && rows.length === 0 ? (
            <p className="px-3 py-2 text-xs text-slate-500">Searching customers…</p>
          ) : (
            rows.map((c, idx) => (
              <button
                key={c.id}
                type="button"
                role="option"
                aria-selected={idx === hi}
                className={`flex w-full items-start justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-[13px] last:border-b-0 ${
                  idx === hi ? "bg-emerald-50" : "hover:bg-slate-50"
                }`}
                onMouseEnter={() => setHi(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(c);
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold text-slate-900">{c.name}</span>
                    {c.phone && <span className="shrink-0 text-xs text-slate-600 tabular-nums">{c.phone}</span>}
                  </div>
                  {c.address && <p className="truncate text-xs text-slate-500">{c.address}</p>}
                </div>
                {c.balance !== 0 && (
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                      c.balance > 0 ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"
                    }`}
                  >
                    {c.balance > 0 ? `Due ₹${money(c.balance)}` : `Adv ₹${money(c.balance)}`}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

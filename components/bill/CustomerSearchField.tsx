"use client";
import { useEffect, useRef, useState } from "react";
import { useCustomers } from "@/lib/useSearch";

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
  const { rows, loading, error } = useCustomers(open && !disabled ? value : null);
  const [hi, setHi] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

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
          onFocus={() => { setOpen(true); setHi(0); }}
          onChange={(e) => {
            onChangeName(e.target.value);
            setOpen(true);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (!open) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true); setHi(0);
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
              setOpen(true); setHi(0);
            }}
          >
            ✕
          </button>
        )}
      </div>

      {open && error && <p role="alert" className="text-xs text-red-700">{error}</p>}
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

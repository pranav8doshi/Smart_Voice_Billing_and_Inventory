"use client";

import { formatDate, isoDate } from "@/lib/format";

/** The browser controls the native date format. Keep it as a calendar shortcut only. */
export function DateField({ value, onChange, className = "input" }: {
  value: string; onChange: (value: string) => void; className?: string;
}) {
  return (
    <span className="relative block w-full min-w-0">
      <input className={className + " pl-1.5 pr-8 tabular-nums"} inputMode="numeric" placeholder="DD/MM/YYYY"
        aria-label="Date (DD/MM/YYYY)" value={value} onChange={e => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
          onChange([digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join("/"));
        }} />
      <span className="absolute inset-y-0 right-0 flex w-8 items-center justify-center overflow-hidden rounded text-slate-600 focus-within:ring-2 focus-within:ring-emerald-600">
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M7 3v4m10-4v4M3 10h18" />
        </svg>
        <input type="date" aria-label="Choose date from calendar" className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          value={isoDate(value)} onChange={e => onChange(formatDate(e.target.value))}
          onClick={e => e.currentTarget.showPicker?.()} />
      </span>
    </span>
  );
}

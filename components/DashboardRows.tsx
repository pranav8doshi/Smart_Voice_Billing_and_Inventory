import { useId, useState, type ReactNode } from "react";

const previewSize = 5;

export function DashboardRows<T>({ rows, children }: {
  rows: T[];
  children: (visible: T[]) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <>
      <div id={id} className={expanded ? "max-h-96 overflow-y-auto" : undefined}>
        {children(expanded ? rows : rows.slice(0, previewSize))}
      </div>
      {rows.length > previewSize && (
        <button type="button" aria-expanded={expanded} aria-controls={id}
          className="mt-2 min-h-10 w-full rounded-lg bg-slate-50 text-sm font-semibold text-emerald-800 hover:bg-emerald-50"
          onClick={() => setExpanded(open => !open)}>
          {expanded ? "Show fewer" : "Show all " + rows.length}
        </button>
      )}
    </>
  );
}

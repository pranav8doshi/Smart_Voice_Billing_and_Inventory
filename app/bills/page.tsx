"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@/components/Icon";
import { BillSheets, download, layoutSavedBill, shareBill } from "@/components/bill/BillDocument";
import { loadBill } from "@/lib/loadBill";
import type { Sheet } from "@/lib/billLayout";
import { useSearch } from "@/lib/useSearch";
import { customerTerm } from "@/lib/search";
import { useAuth } from "@/components/AuthProvider";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { formatDate, rupees } from "@/lib/format";

type BillRow = {
  id: number; total: number; payment_mode: string; customer_name: string | null; created_at: string;
  bill_no?: number | null; bill_date?: string | null; customers: { balance: number } | null;
};

const PAGE_SIZE = 100;

async function fetchBills(term: string, signal: AbortSignal, page: number): Promise<BillRow[]> {
  let query = supabaseBrowser().from("bills")
    .select("id, total, payment_mode, customer_name, created_at, bill_no, bill_date, customers(balance)")
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  if (/^\d+$/.test(term)) query = query.or(`bill_no.eq.${term},customer_phone.ilike.%${term}%`);
  else if (term) query = query.ilike("customer_name", `%${term.replace(/[%_,()]/g, "")}%`);
  const result = await query.abortSignal(signal);
  if (result.error) throw result.error;
  return (result.data ?? []).map(b => ({ ...b,
    customers: Array.isArray(b.customers) ? b.customers[0] ?? null : b.customers }));
}

export default function BillsPage() {
  const isOwner = useAuth().profile.role === "owner";
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const fetchPage = useCallback((term: string, signal: AbortSignal) => fetchBills(term, signal, page), [page]);
  const { rows, loading, error } = useSearch(customerTerm(q), fetchPage, revision);
  const bills = rows.slice(0, PAGE_SIZE);
  const [ids, setIds] = useState<number[]>([]);
  const [selecting, setSelecting] = useState(false);
  const selected = bills.filter(b => ids.includes(b.id));
  const all = bills.length > 0 && selected.length === bills.length;
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState("");
  const [printing, setPrinting] = useState<{ sheets: Sheet[]; number: number }[]>([]);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState<{ id: number; file: File }>();

  useEffect(() => {
    const clearPrint = () => setPrinting([]);
    window.addEventListener("afterprint", clearPrint);
    return () => {
      window.removeEventListener("afterprint", clearPrint);
      request.current?.abort();
    };
  }, []);

  function changePage(index: number) {
    setPage(index);
    setIds([]);
    setNotice("");
    setRetry(undefined);
  }

  async function run(targets: BillRow[], action: "share" | "print" | "download" | "delete") {
    if (busy || !targets.length) return;
    const [first] = targets;
    const number = first.bill_no ?? first.id;
    const count = targets.length;
    const label = count === 1 ? "bill #" + number : count + " bills";
    const total = rupees(targets.reduce((sum, b) => sum + Number(b.total), 0));
    if (action === "delete" && (!isOwner || !window.confirm(
      `Delete ${label} totalling ${total}?\n\nThis restores sold stock and reverses the bills and recorded payments in customer balances. It does not refund money. This cannot be undone.`
    ))) return;

    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setBusy((action === "delete" ? "Deleting " : "Preparing ") + label + "…");
    setNotice("");
    setRetry(undefined);
    try {
      if (action === "delete") {
        const { data, error } = await supabaseBrowser().rpc("delete_bills", { bill_ids: targets.map(b => b.id) });
        if (error || data !== count) throw new Error("Delete failed");
        changePage(count === bills.length && rows.length <= PAGE_SIZE ? Math.max(0, page - 1) : page);
        setSelecting(false);
        setRevision(n => n + 1);
        setNotice(`Deleted ${label}. Stock and balances updated.`);
        return;
      }
      let file = action === "share" && retry?.id === first.id ? retry.file : undefined;
      if (!file) {
        const documents: typeof printing = [];
        // Bound concurrent requests and preserve the visible order of the selection.
        for (let i = 0; i < count; i += 5) {
          const batch = await Promise.all(targets.slice(i, i + 5).map(b => loadBill(b.id, signal)));
          if (signal.aborted) return;
          for (const saved of batch) {
            if (!saved) throw new Error("Bill missing");
            documents.push({ sheets: layoutSavedBill(saved), number: saved.bill_no ?? saved.id });
          }
        }
        if (action === "print") {
          flushSync(() => setPrinting(documents));
          window.print();
          return;
        }
        const { billPdf } = await import("@/lib/billPdf");
        file = await billPdf(documents.flatMap(doc => doc.sheets), count === 1 ? number : "Batch-" + count);
        if (signal.aborted) return;
      }
      if (action === "download") {
        download(file);
        return;
      }
      try {
        setNotice(await shareBill(file, number));
      } catch {
        setRetry({ id: first.id, file });
        setNotice(`PDF ready. Tap Share again on bill #${number} or open it to download.`);
      }
    } catch {
      if (!signal.aborted) {
        setPrinting([]);
        if (action === "delete") {
          setIds([]);
          setRevision(n => n + 1);
          setNotice("Could not confirm deletion. Check the refreshed list before trying again.");
        } else setNotice("Could not prepare the selected bills. Please try again.");
      }
    } finally {
      if (!signal.aborted) setBusy("");
    }
  }

  const checkbox = "size-4 shrink-0 cursor-pointer accent-emerald-700";
  const rowAction = "grid h-11 w-10 place-items-center rounded-lg text-emerald-800 hover:bg-emerald-100 disabled:opacity-50";
  const grid = "items-center gap-1 px-3 " + (selecting ? "grid-cols-[1.5rem_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_auto]");
  const columns = "lg:grid lg:grid-cols-[0.7fr_1fr_1.6fr_0.7fr_1fr_1fr] lg:items-center lg:gap-2";
  const actionClass = "inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";

  return (
    <>
      {printing.length > 0 && <div className="hidden print:block">
        {printing.map(doc => <BillSheets key={doc.number} {...doc} />)}
      </div>}
      <div className={printing.length ? "print:hidden" : undefined}>
        <h1 className="page-title">Past Bills</h1>
        <div className="px-2 sm:px-4">
          <div className="flex items-center gap-2">
            <input className="input min-w-0 flex-1" placeholder="Bill no., name or phone" value={q} disabled={!!busy}
              onChange={e => { setQ(e.target.value); changePage(0); }} />
            <button className={(selecting ? "btn-primary" : "btn-secondary") + " px-3 text-sm"}
              aria-pressed={selecting} disabled={!!busy || (!selecting && !bills.length)}
              onClick={() => { setSelecting(!selecting); setIds([]); setNotice(""); }}>
              <Icon name={selecting ? "check" : "select"} size={17} />{selecting ? "Done" : "Manage"}
            </button>
          </div>
          {selecting && bills.length > 0 && (
            <div className="sticky top-14 z-10 mt-2 flex flex-wrap items-center justify-between gap-x-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1">
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-medium">
                <input type="checkbox" className={checkbox} checked={all} disabled={!!busy}
                  ref={el => { if (el) el.indeterminate = selected.length > 0 && !all; }}
                  onChange={() => setIds(all ? [] : bills.map(b => b.id))} />
                All on page ({bills.length})
              </label>
              {selected.length > 0 && <>
                <span className="text-xs font-semibold text-emerald-800">
                  {selected.length} selected · {rupees(selected.reduce((sum, b) => sum + Number(b.total), 0))}
                </span>
                <div className="flex w-full items-center justify-between text-slate-700 md:ml-auto md:w-auto">
                  <button className={actionClass} disabled={!!busy} onClick={() => run(selected, "download")}><Icon name="download" size={16} /> PDF</button>
                  <button className={actionClass} disabled={!!busy} onClick={() => run(selected, "print")}><Icon name="printer" size={16} /> Print</button>
                  {isOwner && <button className={actionClass + " text-red-700"} disabled={!!busy} onClick={() => run(selected, "delete")}><Icon name="trash" size={16} /> Delete</button>}
                  <button className={actionClass} disabled={!!busy} onClick={() => setIds([])}>Clear</button>
                </div>
              </>}
            </div>
          )}
          {(busy || notice) && <p role="status" className="pt-2 text-sm">{busy || notice}</p>}
          {error ? <p role="alert" className="text-red-700">{error}</p> : loading ? (
            <p className="py-6 text-center text-slate-500">Loading…</p>
          ) : bills.length === 0 ? (
            <p className="py-6 text-center text-slate-500">No bills found.</p>
          ) : (
            <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className={grid + " hidden bg-slate-100 py-2 text-xs font-semibold text-slate-600 lg:grid"}>
                {selecting && <span />}
                <div className={columns}><span>Bill No</span><span>Date</span><span>Customer</span><span>Type</span>
                  <span className="text-right">Amount</span><span className="text-right">Account now</span></div>
                {!selecting && <span className={isOwner ? "w-30 text-center" : "w-20 text-center"}>Actions</span>}
              </div>
              <ul className="divide-y divide-slate-100">
                {bills.map(b => {
                  const number = b.bill_no ?? b.id;
                  const checked = ids.includes(b.id);
                  const due = Number(b.customers?.balance ?? 0);
                  const details = (
                      <span className={columns + " grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-1 py-2 text-sm"}>
                        <span className="col-start-1 row-start-1 truncate font-semibold lg:col-auto lg:row-auto">#{number}
                          <span className="lg:hidden"> {b.customer_name ?? "Cash customer"}</span>
                        </span>
                        <span className="col-start-1 row-start-2 text-xs text-slate-500 lg:col-auto lg:row-auto lg:text-sm">{formatDate(b.bill_date || b.created_at)}</span>
                        <span className="hidden truncate lg:block" title={b.customer_name ?? ""}>{b.customer_name ?? "Cash customer"}</span>
                        <span className="hidden text-xs uppercase lg:block">{b.payment_mode}</span>
                        <span className="text-right font-semibold">{rupees(b.total)}</span>
                        <span className={`text-right text-xs lg:text-sm ${due > 0 ? "text-amber-700" : "text-slate-400"}`}>
                          {!b.customers ? "—" : due === 0 ? "Settled" :
                            <>{due > 0 ? "Due " : "Advance "}{rupees(Math.abs(due))}</>}
                        </span>
                      </span>
                  );
                  if (selecting) return (
                    <li key={b.id}>
                      <label className={"grid min-h-11 cursor-pointer " + grid + (checked ? " bg-emerald-50" : " hover:bg-slate-50")}>
                        <input type="checkbox" className={checkbox} aria-label={`Select bill ${number}`} checked={checked} disabled={!!busy}
                          onChange={() => setIds(checked ? ids.filter(id => id !== b.id) : [...ids, b.id])} />
                        {details}
                      </label>
                    </li>
                  );
                  return (
                    <li key={b.id} className={"grid hover:bg-slate-50 " + grid}>
                      <Link href={`/bills/${b.id}`} className="min-w-0">{details}</Link>
                      <div className="flex">
                        {isOwner && <Link href={`/bills/${b.id}?edit=1`} prefetch={false}
                          title={`Edit bill ${number}`} aria-label={`Edit bill ${number}`} className={rowAction}>
                          <Icon name="edit" size={18} />
                        </Link>}
                        {(["share", "print"] as const).map(action => {
                          const title = (action === "share" ? "Share" : "Print") + " bill " + number;
                          return <button key={action} title={title} aria-label={title} disabled={!!busy}
                            className={rowAction}
                            onClick={() => run([b], action)}>
                            <Icon name={action === "share" ? "share" : "printer"} size={18} />
                          </button>;
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {(page > 0 || rows.length > PAGE_SIZE) && <div className="flex items-center justify-between pt-2 text-sm">
            <button disabled={!page || !!busy || loading} className={actionClass} onClick={() => changePage(page - 1)}>Previous</button>
            Page {page + 1}
            <button disabled={rows.length <= PAGE_SIZE || !!busy} className={actionClass} onClick={() => changePage(page + 1)}>Next</button>
          </div>}
        </div>
      </div>
    </>
  );
}

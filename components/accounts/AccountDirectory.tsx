"use client";
import Link from "next/link";
import { useState } from "react";
import { useSearch } from "@/lib/useSearch";
import { useAuth } from "@/components/AuthProvider";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Icon } from "@/components/Icon";
import { accounts, balanceText, directoryRows, type Account, type Kind, type Ledger, type Receipt } from "@/lib/accounts";
import { directoryDocument, receiptDocument, type AccountDocument } from "@/lib/accountDocuments";
import { formatDate, rupees } from "@/lib/format";
import { customerTerm } from "@/lib/search";
import { mobileNumber } from "@/lib/validation";
import { AccountForm, Dialog } from "./AccountDialog";
import { AccountPreview } from "./AccountPreview";
import { AccountLedger } from "./AccountLedger";

type Panel = { type: "edit" | "payment" | "menu"; account?: Account };
const fetchCustomers = () => accounts("customer", "list");
const fetchSuppliers = () => accounts("supplier", "list");
const small = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";
const icon = "inline-grid size-10 place-items-center rounded-lg text-slate-600 hover:bg-emerald-50 hover:text-emerald-800";

export function AccountDirectory({ kind }: { kind: Kind }) {
  const owner = useAuth().profile.role === "owner";
  const supplier = kind === "supplier";
  const title = supplier ? "Suppliers" : "Customers";
  const [revision, setRevision] = useState(0);
  const { rows, loading, error: searchError } = useSearch("", supplier ? fetchSuppliers : fetchCustomers, revision);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("active");
  const [sort, setSort] = useState("name");
  const [panel, setPanel] = useState<Panel>();
  const [managing, setManaging] = useState(false);
  const [ids, setIds] = useState<number[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>();
  const [doc, setDoc] = useState<AccountDocument>();
  const [merge, setMerge] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const term = customerTerm(q);
  const visible = (rows ?? []).filter(a => a.archived === (filter === "archived")
    && (filter !== "due" || a.balance > 0) && (filter !== "advance" || a.balance < 0)
    && (filter !== "settled" || a.balance === 0)
    && customerTerm([a.name, a.phone, a.address].join(" ")).includes(term));
  if (sort === "balance") visible.sort((a,b) => b.balance - a.balance);
  if (sort === "purchased") visible.sort((a,b) => (b.total_purchased ?? 0) - (a.total_purchased ?? 0));
  if (sort === "recent") visible.sort((a,b) => (b.last_date ?? "").localeCompare(a.last_date ?? ""));
  const chosen = new Set(ids);
  const selected = visible.filter(a => chosen.has(a.id));
  const selectedIds = selected.map(a => a.id);
  const menu = panel?.type === "menu" ? panel.account : undefined;
  const phone = mobileNumber(menu?.phone ?? "");
  const archived = filter === "archived";
  const close = () => setPanel(undefined);

  function refresh(text: string) {
    close();
    setNotice(text);
    setError("");
    setIds([]);
    setManaging(false);
    setLedgers(undefined);
    setMerge(undefined);
    setRevision(r => r + 1);
  }
  function saved(receipt?: Receipt) {
    refresh(receipt ? "Payment saved." : "Account saved.");
    if (receipt) setDoc(receiptDocument(kind, receipt));
  }
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    close();
    try { await task(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { setBusy(false); }
  }
  function history(targets: number[]) {
    void perform(async () => {
      const result = await accounts(kind, "ledger", targets);
      setLedgers(result);
      window.scrollTo(0, 0);
    });
  }
  function update(action: "delete" | "archive" | "restore" | "merge", targets: number[]) {
    const label = action === "merge" ? "Merge" : action === "archive" ? "Archive" : action === "restore" ? "Restore" : "Delete";
    const text = action === "merge" ? " Combine all account records under the selected contact. This cannot be undone."
      : action === "delete" && !supplier
        ? " This permanently removes the selected accounts and any outstanding dues or advances. Past bills and payment records remain. Stock will not change."
        : action === "delete" ? " This cannot be undone. Archive accounts with history instead." : "";
    if (!window.confirm(label + " " + targets.length + " " + kind + (targets.length === 1 ? "" : "s") + "?" + text)) return;
    setMerge(undefined);
    void perform(async () => {
      if (!supplier && action === "delete") {
        const { error } = await supabaseBrowser().rpc("remove_customers", { ids: targets });
        if (error) throw new Error(error.message);
      } else await accounts(kind, action, targets);
      refresh(label + " completed.");
    });
  }
  async function excel() {
    const { default: writeXlsxFile } = await import("write-excel-file/browser");
    await writeXlsxFile(directoryRows(selected), { sheet: title, stickyRowsCount: 1 }).toFile(title + ".xlsx");
  }
  const form = panel && panel.type !== "menu" && <AccountForm kind={kind} owner={owner} account={panel.account}
    payment={panel.type === "payment"} close={close} saved={saved} />;
  if (doc) return <AccountPreview doc={doc} close={() => setDoc(undefined)} />;
  if (ledgers) return <><AccountLedger ledgers={ledgers} back={() => setLedgers(undefined)} preview={setDoc}
    pay={account => setPanel({ type: "payment", account })} />{form}</>;
  const grid = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 md:grid-cols-[1.4fr_1fr_1.3fr_1fr_1fr]";
  return (
    <div className="space-y-3 px-3 pt-4 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <div className="flex gap-2">
          {supplier && <Link href="/inventory/purchases" className="btn-secondary px-3 text-sm">Bills</Link>}
          <button disabled={busy} className="btn-primary px-3 text-sm" onClick={() => setPanel({ type: "edit" })}>
            <Icon name="plus" size={17} /> Add {kind}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" placeholder="Name, mobile or address" aria-label="Search accounts"
          value={q} onChange={e => { setQ(e.target.value); setIds([]); }} />
        {owner && <button className={(managing ? "btn-primary" : "btn-secondary") + " px-3 text-sm md:order-last"}
          onClick={() => { setManaging(!managing); setIds([]); }} disabled={busy}>
          <Icon name={managing ? "check" : "select"} size={16} />{managing ? "Done" : "Manage"}
        </button>}
        <div className="grid w-full grid-cols-2 gap-2 md:contents">
        <select aria-label="Account filter" className="input min-w-0 flex-1 md:max-w-40" value={filter}
          onChange={e => { setFilter(e.target.value); setIds([]); }}>
          <option value="active">All active</option>
          {!supplier && <><option value="due">Outstanding</option>
          <option value="settled">Settled</option><option value="advance">Advance</option></>}
          {owner && <option value="archived">Archived</option>}
        </select>
        <select aria-label="Sort accounts" className="input min-w-0 flex-1 md:max-w-44" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="name">Name A–Z</option>{!supplier && <option value="balance">Highest due</option>}<option value="recent">Last activity</option>
          {supplier && <option value="purchased">Most purchased</option>}
        </select>
        </div>
      </div>
      {managing && visible.length > 0 && <div className="sticky top-14 z-10 rounded-xl border border-emerald-200 bg-emerald-50 px-3">
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
          <label className="flex min-h-11 items-center gap-2 font-medium">
            <input type="checkbox" className="size-4 accent-emerald-700" checked={selected.length === visible.length}
              ref={el => { if (el) el.indeterminate = !!selected.length && selected.length < visible.length; }}
              onChange={() => setIds(selected.length === visible.length ? [] : visible.map(a => a.id))} />
            All results ({visible.length})
          </label>
          {selected.length > 0 && <span className="font-semibold text-emerald-800">{selected.length} selected · {rupees(selected.reduce((sum,a) => sum + (supplier ? a.total_purchased ?? 0 : a.balance),0))}{supplier && " purchased"}</span>}
        </div>
        {selected.length > 0 && <fieldset disabled={busy} className="flex flex-wrap items-center border-t border-emerald-100">
          <button className={small} onClick={() => history(selectedIds)}>Statements</button>
          <button className={small} onClick={() => setDoc(directoryDocument(selected))}>PDF</button>
          <button className={small} onClick={() => perform(excel)}>Excel</button>
          {!archived && selected.length > 1 && <button className={small} onClick={() => setMerge(selectedIds[0])}>Merge</button>}
          <button className={small} onClick={() => update(archived ? "restore" : "archive", selectedIds)}>{archived ? "Restore" : "Archive"}</button>
          <button className={small + " text-red-700"} onClick={() => update("delete", selectedIds)}>Delete</button>
          <button className={small} onClick={() => setIds([])}>Clear</button>
        </fieldset>}
      </div>}
      {(error || searchError) && <p role="alert" className="text-sm text-red-700">{error || searchError} <button className="underline" onClick={() => refresh("")}>Refresh</button></p>}
      {(notice || busy) && <p role="status" className="text-sm text-emerald-800">{busy ? "Working…" : notice}</p>}
      {loading ? <p>Loading…</p> : !visible.length ? <p className="py-6 text-center text-slate-500">No matching accounts.</p> :
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="hidden items-center gap-2 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600 md:flex">
            {managing && <span className="w-4" />}
            <div className={grid + " flex-1"}><span>Name</span><span>Mobile</span><span>Address</span><span>Last activity</span>
              <span className="text-right">{supplier ? "Total purchased" : "Balance"}</span></div>
            {!managing && <span className="w-20 text-center">Actions</span>}
          </div>
          <ul className="divide-y divide-slate-100">
            {visible.map(a => {
              const checked = chosen.has(a.id);
              const details = <span className={grid + " grow text-left text-sm"}>
                <span className="col-start-1 row-start-1 font-semibold wrap-anywhere md:col-auto md:row-auto">{a.name}</span>
                <span className="col-start-1 row-start-2 text-xs text-slate-500 md:col-auto md:row-auto md:text-sm">
                  {a.phone || (supplier ? "" : "—")}
                  {supplier && <span className="block md:hidden">{formatDate(a.last_date)}</span>}
                </span>
                <span className="hidden text-slate-600 wrap-anywhere md:block">{a.address || (supplier ? "" : "—")}</span>
                <span className="hidden text-xs text-slate-500 md:block">{formatDate(a.last_date) || "—"}</span>
                {supplier ? <span className="row-span-2 self-center text-right tabular-nums md:row-span-1">
                  <span className="block text-xs text-slate-500 md:hidden">Total purchased</span>
                  <span className="block font-semibold">{a.total_purchased == null ? "Unavailable" : rupees(a.total_purchased)}</span>
                </span> : <span className={"text-right font-semibold tabular-nums " + (a.balance > 0 ? "text-amber-800" : "text-emerald-800")}>{balanceText(a.balance)}</span>}
                {!supplier && <span className="text-right text-xs text-slate-500 md:hidden">{formatDate(a.last_date)}</span>}
              </span>;
              return <li key={a.id} className={"flex items-center gap-2 px-3 hover:bg-slate-50 " + (checked ? "bg-emerald-50" : "")}>
                {managing ? <label className="flex min-h-12 grow cursor-pointer items-center gap-2 py-2">
                  <input type="checkbox" className="size-4 shrink-0 accent-emerald-700" checked={checked} aria-label={"Select " + a.name}
                    onChange={() => setIds(checked ? ids.filter(id => id !== a.id) : [...ids,a.id])} />{details}
                </label> : <>
                  <button disabled={busy} className="min-w-0 flex-1 py-3" onClick={() => owner ? history([a.id]) : setPanel({type:"menu",account:a})}>{details}</button>
                  <div className="flex">
                    <button disabled={busy} className={icon} aria-label={"Edit " + a.name} onClick={() => setPanel({ type:"edit",account:a })}><Icon name="edit" size={17}/></button>
                    <button disabled={busy} className={icon} aria-label={"More options for " + a.name} onClick={() => setPanel({type:"menu",account:a})}><Icon name="more" size={19}/></button>
                  </div>
                </>}
              </li>;
            })}
          </ul>
        </div>}
      {form}
      {menu && <Dialog title={menu.name} close={close}>
        <p className="mb-3 text-sm text-slate-600">{[menu.phone, menu.address, supplier ? "Total purchased " + rupees(menu.total_purchased) : balanceText(menu.balance)].filter(Boolean).join(" · ")}</p>
        <div className="grid text-left text-sm font-medium [&>*]:rounded-lg [&>*]:p-3 [&>*]:text-left [&>*:hover]:bg-slate-50">
          {!supplier && !menu.archived && <button className="bg-emerald-50 text-emerald-800" onClick={() => setPanel({type:"payment",account:menu})}>Receive payment</button>}
          {owner && <button onClick={() => history([menu.id])}>{supplier ? "Purchase" : "Billing"} history & statement</button>}
          {phone ? <>
            <a href={"tel:+91" + phone}>Call {phone}</a>
            {!supplier && menu.balance>0 && !menu.archived && <a className="text-emerald-800" target="_blank" rel="noopener noreferrer"
              href={"https://wa.me/91"+phone+"?text="+encodeURIComponent("Hello "+menu.name+", a reminder from Vinod Auto Parts. Your outstanding balance is "+rupees(menu.balance)+". Please arrange payment when convenient. If already paid, please share the payment details. Thank you.")}>
              Prepare WhatsApp payment reminder · {rupees(menu.balance)}
            </a>}
            <a href={"https://wa.me/91" + phone} target="_blank" rel="noopener noreferrer">WhatsApp</a>
          </> : <button onClick={() => setPanel({type:"edit",account:menu})}>Add mobile for calls and WhatsApp</button>}
          {owner && <button onClick={() => update(menu.archived ? "restore" : "archive",[menu.id])}>{menu.archived ? "Restore" : "Archive"}</button>}
          {owner && (!supplier || (!menu.transactions && !menu.balance)) &&
            <button className="text-red-700" onClick={() => update("delete",[menu.id])}>{supplier ? "Delete" : "Delete customer"}</button>}
        </div>
      </Dialog>}
      {merge !== undefined && <Dialog title="Merge duplicate accounts" close={() => setMerge(undefined)}>
        <p className="mb-3 text-sm">Choose the contact to keep. The other profiles will be removed and their history will move to this account.</p>
        {selected.map(a => <label key={a.id} className="flex items-center gap-2 border-t border-slate-100 py-3 text-sm">
          <input type="radio" name="keep" checked={merge === a.id} onChange={() => setMerge(a.id)} />
          {[a.name, a.phone, supplier ? rupees(a.total_purchased) : balanceText(a.balance)].filter(Boolean).join(" · ")}
        </label>)}
        <button className="btn-primary mt-2 w-full" onClick={() => update("merge",[merge,...selectedIds.filter(id => id !== merge)])}>Merge accounts</button>
      </Dialog>}
    </div>
  );
}

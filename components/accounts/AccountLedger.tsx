import Link from "next/link";
import { useState } from "react";
import { balanceText, description, statement, type Ledger } from "@/lib/accounts";
import { receiptDocument, statementDocument, type AccountDocument } from "@/lib/accountDocuments";
import { formatDate, rupees } from "@/lib/format";
import { Icon } from "../Icon";

export function AccountLedger({ ledgers, back, preview, pay }: {
  ledgers: Ledger[]; back: () => void; preview: (doc: AccountDocument) => void; pay: (a: Ledger) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const first = ledgers[0];
  const supplier = first.kind === "supplier";
  const invalid = !!from && !!to && from > to;
  return <div className="space-y-3 px-3 pt-4">
    <button className="text-sm font-semibold text-emerald-800" onClick={back}>← {supplier ? "Suppliers" : "Customers"}</button>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-bold">{ledgers.length === 1 ? first.name : ledgers.length + " statements"}</h1>
      {!supplier && ledgers.length === 1 && !first.archived && <button className="btn-primary px-3" onClick={() => pay(first)}>
        Receive payment
      </button>}
    </div>
    <div className="flex flex-wrap items-end gap-2 text-sm">
      <label className="min-w-0 flex-1">From<input type="date" className="input mt-1" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label className="min-w-0 flex-1">To<input type="date" className="input mt-1" value={to} onChange={e => setTo(e.target.value)} /></label>
      <button className="btn-secondary w-full px-3 sm:w-auto" disabled={invalid}
        onClick={() => preview(statementDocument(ledgers, from, to))}><Icon name="printer" size={17}/> PDF · Print · Share</button>
    </div>
    {invalid ? <p role="alert">End date must be on or after the start date.</p> : ledgers.map(a => {
      const { opening, closing, rows, purchased } = statement(a, from, to);
      return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" key={a.id}>
        <div className="flex flex-wrap justify-between gap-2 border-b border-slate-200 p-3 text-sm">
          <div><h2 className="font-semibold">{a.name}</h2><p className="text-slate-500">{[a.phone, a.address].filter(Boolean).join(" · ")}</p></div>
          {supplier ? <div>Total purchased<p className="font-bold text-emerald-800">{rupees(purchased)}</p></div> : <>
          <div>Opening balance<p className="font-semibold">{balanceText(opening)}</p></div>
          <div>Closing balance<p className="font-bold text-emerald-800">{balanceText(closing)}</p></div>
          </>}
        </div>
        {rows.length === 0 ? <p className="p-5 text-center text-slate-500">No transactions in this period.</p> :
          <div className="overflow-x-auto">
            <table className={"w-full text-right text-sm tabular-nums [&_td]:p-3 [&_th]:p-3 " + (supplier ? "" : "min-w-[560px]")}>
              <thead className="bg-slate-50 text-xs text-slate-600"><tr>
                <th className="text-left">Date</th><th className="text-left">Particulars</th>
                {supplier ? <th>Purchase</th> : <><th>Bill</th><th>Received</th><th>Balance</th></>}
              </tr></thead>
              <tbody>{rows.map(e => <tr className="border-t border-slate-100" key={e.category + e.id}>
                <td className="text-left">{formatDate(e.day)}</td>
                <td className="max-w-80 text-left wrap-anywhere">
                  {e.category === "Payment" ?
                    <button className="text-left font-medium text-emerald-800 underline" title="View receipt"
                      onClick={() => preview(receiptDocument(a.kind, { id: e.id, account_name: e.account_name ?? a.name,
                        amount: e.paid, method: e.method ?? "", note: e.note, balance_after: e.balance_after ?? e.balance, created_at: e.day }))}>
                      {description(e)} · Receipt
                    </button> :
                    <Link className="font-medium text-emerald-800 underline" href={supplier ? "/inventory/purchases?id=" + e.id : "/bills/" + e.id}>{description(e)}</Link>}
                </td>
                <td>{e.category === "Payment" ? "—" : rupees(e.charge)}</td>
                {!supplier && <><td>{rupees(e.paid)}</td>
                <td className="font-semibold">{balanceText(e.balance)}</td></>}
              </tr>)}</tbody>
            </table>
          </div>}
      </section>;
    })}
  </div>;
}

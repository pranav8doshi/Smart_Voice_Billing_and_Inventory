import { balanceLabel } from "@/lib/payments";
import type { BillState } from "./useBillEditor";

const money = (value: number) => "₹ " + value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PreviousBalance({ bill }: { bill: Pick<BillState,
  "isOwner" | "prevBalance" | "prevOverride" | "setPrevOverride" | "busy" | "processing" | "submitted" | "lookupMessage"> }) {
  const { isOwner, prevBalance, prevOverride, setPrevOverride } = bill;
  const editing = isOwner && prevOverride !== null;
  const disabled = bill.busy || bill.processing || bill.submitted || !!bill.lookupMessage;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>Previous balance</span>
      <div className="ml-auto flex items-center gap-2">
        {editing ? (
          <input aria-label="Previous balance in rupees" className="input !w-28 !min-h-9 text-right"
            inputMode="decimal" value={prevOverride} placeholder={String(prevBalance ?? 0)}
            onFocus={e => e.target.select()} onChange={e => setPrevOverride(e.target.value)} disabled={disabled} />
        ) : <span className="tabular-nums">{bill.lookupMessage ? "—" : money(prevBalance ?? 0)}</span>}
        {isOwner && <button type="button" disabled={disabled}
          className="min-h-9 text-xs font-semibold text-emerald-800 underline disabled:opacity-50"
          aria-label={editing ? "Use automatic previous balance" : "Edit previous balance"}
          onClick={() => setPrevOverride(editing ? null : String(prevBalance ?? 0))}>
          {editing ? "Reset" : "Edit"}
        </button>}
      </div>
    </div>
  );
}

export function PaymentSummary({ bill, showBalance = true }: { bill: BillState; showBalance?: boolean }) {
  const { lookupMessage, mismatch, payable, received, balanceAfter, setReceivedOverride } = bill;
  if (lookupMessage) return (
    <div role="status" className="rounded bg-amber-50 p-2 text-amber-900">
      {lookupMessage}
      {mismatch && <button type="button" className="block py-2 font-semibold underline"
        onClick={() => bill.selectCustomer(mismatch)}>Use {mismatch.name} · {mismatch.phone}</button>}
    </div>
  );
  return (
    <div className="space-y-2 border-t border-slate-200 pt-2 md:space-y-1 md:pt-1 tabular-nums">
      {bill.incompleteMobile && (
        <p role="status" className="rounded bg-amber-50 p-2 text-amber-900">
          Before saving, update this customer’s 10-digit mobile number in Customers, then reselect them here.
        </p>
      )}
      <div className="flex justify-between font-semibold"><span>Total Payable</span><span>{money(payable)}</span></div>
      <label className="flex items-center justify-between gap-2">
        Amount Received ₹
        <input className="input max-md:!min-h-10 !w-32 text-right md:max-w-28 md:min-h-8" inputMode="decimal" value={received}
          disabled={bill.busy || bill.submitted || bill.processing}
          onFocus={e => e.target.select()} onChange={e => setReceivedOverride(e.target.value)} />
      </label>
      {balanceAfter === null ? <p className="text-red-700">Enter a valid amount with up to two decimal places.</p> :
        showBalance && <div aria-live="polite" className={balanceAfter > 0 ? "text-red-700" : "text-emerald-700"}>
          <div className="flex justify-between font-bold">
            <span>{balanceLabel(balanceAfter)}</span><span>{money(Math.abs(balanceAfter))}</span>
          </div>
        </div>}
    </div>
  );
}

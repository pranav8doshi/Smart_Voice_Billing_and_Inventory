import { useEffect, useRef, useState, type ReactNode } from "react";
import { accounts, balanceText, type Account, type Kind, type Receipt } from "@/lib/accounts";
import { MOBILE_HINT, mobileNumber, validAmount } from "@/lib/validation";
import { Icon } from "../Icon";

export function Dialog({ title, close, children, busy }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,28rem)] overflow-y-auto rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/40">
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold wrap-anywhere">{title}</h2>
      <button aria-label="Close" disabled={busy} className="rounded-lg p-2 hover:bg-slate-100" onClick={close}><Icon name="x" /></button>
    </div>
    {children}
  </dialog>;
}

export function AccountForm({ kind, account, owner, payment, close, saved }: {
  kind: Kind; account?: Account; owner: boolean; payment: boolean; close: () => void;
  saved: (receipt?: Receipt) => void;
}) {
  const supplier = kind === "supplier";
  const initial = account ? supplier ? account.opening : account.balance : 0;
  const [amount, setAmount] = useState(payment ? "" : String(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const title = payment ? supplier ? "Record payment" : "Receive payment" : (account ? "Edit " : "Add ") + kind;
  const valid = validAmount(amount, !payment) && (!payment || Number(amount) > 0);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = new FormData(e.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const ids = account ? [account.id] : [];
    if (owner && !valid) return setError("Enter a valid amount with up to two decimals.");
    setBusy(true);
    setError("");
    try {
      if (payment && account) {
        if (Number(amount) > account.balance && !window.confirm("This payment creates or increases an advance. Continue?")) return;
        request.current ??= crypto.randomUUID();
        const receipt = await accounts(kind, "pay", ids, { amount: Number(amount), expected: account.balance,
          request: request.current, method: field("method"), note: field("note") });
        saved(receipt);
      } else {
        const phone = mobileNumber(field("phone"));
        if (!phone && (!supplier || field("phone"))) return setError(MOBILE_HINT);
        await accounts(kind, "save", ids, { name: field("name"), phone, address: field("address"),
          ...(owner && Number(amount) !== initial && { amount: Number(amount), expected: account?.balance }) });
        saved();
      }
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to save."); }
    finally { setBusy(false); }
  }

  return <Dialog title={title} busy={busy} close={close}>
    <form onSubmit={submit} className="space-y-3 text-sm [&_label]:block [&_label]:font-medium [&_.input]:mt-1">
      {payment && account ? <>
        <div className="rounded-lg bg-slate-50 p-3"><b>{account.name}</b><p>Current balance · {balanceText(account.balance)}</p></div>
        <label>Amount ₹<input required inputMode="decimal" className="input" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>Payment method<select className="input" name="method"><option>Cash</option><option>UPI</option><option>Bank</option></select></label>
        <label>Note or reference<input maxLength={160} name="note" className="input" /></label>
        {valid && <p className="font-semibold text-emerald-800">After payment · {balanceText((Math.round(account.balance * 100) - Math.round(Number(amount) * 100)) / 100)}</p>}
      </> : <>
        <label>Name<input name="name" className="input" required maxLength={120} defaultValue={account?.name} /></label>
        <label>Mobile number{supplier && " (optional)"}<input name="phone" className="input" type="tel" required={!supplier}
          placeholder="10 digits" defaultValue={account?.phone ?? ""} /></label>
        <label>Address<textarea name="address" className="input min-h-20 py-2" maxLength={350} defaultValue={account?.address ?? ""} /></label>
        {owner && !supplier && <label>{!account ? "Opening" : "Current"} balance ₹
          <input className="input" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
          <span className="text-xs font-normal text-slate-500">Use a negative value for an advance.</span>
        </label>}
      </>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button disabled={busy} className="btn-primary w-full">{busy ? "Saving…" : payment ? "Save payment" : "Save"}</button>
    </form>
  </Dialog>;
}

import { formatDate, rupees } from "./format";
import { supabaseBrowser } from "./supabase/browser";

export type Kind = "customer" | "supplier";
export type Account = {
  total_purchased?: number | null;
  id: number; kind: Kind; name: string; phone: string | null; address: string | null;
  archived: boolean; transactions: number; balance: number; opening: number; last_date: string | null;
};
export type Entry = {
  id: number; day: string; category: "Bill" | "Payment" | "Cancelled" | "Purchase";
  reference: string; charge: number; paid: number; method: string | null; note: string | null;
  historical: boolean; balance_after: number | null; account_name: string | null;
};
export type Ledger = Account & { entries: Entry[] };
export type Receipt = { id: number; account_name: string; amount: number; method: string; note: string | null;
  balance_after: number; created_at: string };
type Actions = {
  list: Account[]; ledger: Ledger[]; pay: Receipt; save: { id: number };
  archive: unknown; restore: unknown; delete: unknown; merge: unknown;
};

export async function accounts<T extends keyof Actions>(kind: Kind, action: T, ids: number[] = [], payload = {}): Promise<Actions[T]> {
  const { data, error } = await supabaseBrowser().rpc("accounts", {
    p_kind: kind, p_action: action, p_ids: ids, p_data: payload,
  });
  if (error) throw new Error(error.code === "23505" ? "This contact already exists." : error.message);
  return data;
}

export function statement(account: Ledger, from = "", to = "") {
  let running = Math.round(account.opening * 100);
  let opening = running;
  const rows = [];
  for (const entry of account.entries) {
    if (to && entry.day > to) break;
    if (!entry.historical) running += Math.round(entry.charge * 100) - Math.round(entry.paid * 100);
    if (from && entry.day < from) {
      opening = running;
      continue;
    }
    rows.push({ ...entry, balance: running / 100 });
  }
  const visible = account.kind === "supplier" ? rows.filter(row => row.category !== "Payment") : rows;
  const purchased = visible.reduce((total, row) => row.category === "Purchase" ? total + Math.round(row.charge * 100) : total, 0);
  return { opening: opening / 100, rows: visible, closing: running / 100, purchased: purchased / 100 };
}

export function description(entry: Entry) {
  const label = entry.category + " #" + entry.reference;
  return label +
    (entry.method ? " · " + entry.method.toUpperCase() : "") + (entry.note ? " · " + entry.note : "");
}

export function directoryRows(rows: Account[]) {
  const supplier = rows[0]?.kind === "supplier";
  return [
    ["Name", "Mobile", "Address", "Last activity", supplier ? "Purchased (INR)" : "Balance (INR)"],
    ...rows.map(a => [a.name, a.phone ?? "", a.address ?? "", formatDate(a.last_date),
      supplier ? a.total_purchased ?? "" : a.balance]),
  ];
}

export function balanceText(n: number) {
  return n < 0 ? rupees(-n) + " advance" : rupees(n);
}

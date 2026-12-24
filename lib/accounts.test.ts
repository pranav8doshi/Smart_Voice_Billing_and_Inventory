import { expect, it } from "vitest";
import { statement, type Ledger, type Entry } from "./accounts";

const invoice: Entry = {
  day: "2026-12-01", id: 1, category: "Purchase", reference: "A", charge: 340.1,
  paid: 0, method: null, note: null, historical: true, balance_after: null, account_name: null,
};
const account: Ledger = {
  id: 1, kind: "supplier", name: "Shop", phone: null, address: null, archived: false,
  opening: 10.25, last_date: "2026-12-27", balance: -0.15, transactions: 3, entries: [
    invoice,
    { ...invoice, id: 2, day: "2026-12-24", historical: false },
    { ...invoice, category: "Payment", day: "2026-12-27", historical: false, charge: 0, paid: 350.50 },
  ],
};

it("keeps historical supplier invoices visible without adding them to the opening amount", () => {
  const data = statement(account);
  expect(data.rows.map(row => row.category)).toEqual(["Purchase", "Purchase"]);
  expect(data.purchased).toBe(680.2);
  expect(data.closing).toBe(account.balance);
});
it("carries forward earlier activity and includes both ends of the selected date range", () => {
  expect(statement(account, "2026-12-27", "2026-12-27")).toMatchObject({opening:350.35,closing:-0.15});
  expect(statement(account, "2026-12-25", "2026-12-26")).toEqual({opening:350.35,rows:[],closing:350.35,purchased:0});
});
it("counts payments made at checkout only once", () => {
  expect(statement({...account,kind:"customer",entries:[
    {...invoice, category:"Bill", historical:false, paid:200.2}
  ]}).closing).toBe(150.15);
});

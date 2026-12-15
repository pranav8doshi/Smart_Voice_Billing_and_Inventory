import { expect, it } from "vitest";
import { validateBillLines } from "./billing";

const stock = new Map([[1, { qty: 3, mrp: 15 }]]);
const line = { item_id: 1, qty: 2, unit_price: null };

it("checks the sum across different prices for the same part", () => {
  expect(validateBillLines([line, { ...line, unit_price: 10 }], stock)).toMatch(/stock/);
  expect(validateBillLines([line, { ...line, qty: 1 }], stock)).toBeNull();
});

it.each([0, -1, 1.5, NaN, Infinity])("rejects quantity %s", qty => {
  expect(validateBillLines([{ ...line, qty }], stock)).toMatch(/whole/);
});

it("blocks missing parts and invalid prices", () => {
  expect(validateBillLines([line], new Map())).toMatch(/load/);
  expect(validateBillLines([{ ...line, unit_price: NaN }], stock)).toMatch(/price/);
  expect(validateBillLines([{ ...line, rate: -1 }], stock)).toMatch(/price/);
});

it.each(["-1", "101", "1.2.3", "12.345"])("rejects invalid discount %s", disc => {
  expect(validateBillLines([{ ...line, disc }], stock)).toMatch(/discount/i);
});
it("rejects excess price precision", () => {
  expect(validateBillLines([{ ...line, unit_price: 1.001 }], stock)).toMatch(/price/);
});

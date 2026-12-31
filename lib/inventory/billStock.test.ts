import { expect, it } from "vitest";
import { stockQuote } from "./billStock";

it("previews the sale discount on the bill and counts units on other lines", () => {
  expect(stockQuote("5", "2", 0, 11, "14.5")?.price).toBe(9.41);
  expect(stockQuote("5", "2", 1, 500, "10")).toEqual({ needed: 3, remaining: 2, price: 450 });
  expect(stockQuote("5", "2", 0, 500, "")?.price).toBe(500);
  expect(stockQuote("1", "2", 0, 500, "")?.remaining).toBe(-1);
});

it("rejects incomplete counts, fractional units and invalid discounts", () => {
  for (const [count, qty, disc] of [["", "2", ""], ["2", "1.2", ""], ["2", "0", ""], ["5", "2", "101"]]) {
    expect(stockQuote(count, qty, 0, 500, disc)).toBeNull();
  }
});

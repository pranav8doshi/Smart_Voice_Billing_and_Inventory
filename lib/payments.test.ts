import { expect, test } from "vitest";
import { balanceLabel, buyingPrice, customerLookupKey, customerNameKey, paymentSummary } from "./payments";

test("a selected customer loads by ID even with a short or missing mobile", () => {
  for (const phone of ["", "1234", "9876543210"]) {
    expect(customerLookupKey(42, phone)).toEqual({ column: "id", value: 42 });
  }
  expect(customerLookupKey(null, "1234")).toBeNull();
  expect(customerLookupKey(null, "9876543210")).toEqual({ column: "customer_key", value: "p:9876543210" });
});

test("discount is applied to MRP and rounded to paise", () => {
  expect(buyingPrice("1000", "20")).toBe("800.00");
  expect(buyingPrice("10.01", "50")).toBe("5.01");
  expect(buyingPrice("50", "")).toBe("50.00");
  expect(buyingPrice("50", "100")).toBe("0.00");
  expect(buyingPrice("50", "101")).toBe("");
  expect(buyingPrice("", "5")).toBe("");
});

test("payment defaults and consecutive balances", () => {
  for (const mode of ["cash", "upi"]) expect(paymentSummary(300, 700, mode, null).balanceAfter).toBe(300);
  expect(paymentSummary(300, 700, "credit", null).balanceAfter).toBe(1000);
  const first = paymentSummary(0, 1000, "cash", "700");
  expect(first.balanceAfter).toBe(300);
  expect(paymentSummary(first.balanceAfter!, 700, "upi", "800")).toEqual({ payable: 1000, received: "800", balanceAfter: 200 });
  expect(paymentSummary(0.1, 0.2, "upi", "0.30").balanceAfter).toBe(0);
  expect(paymentSummary(0, 200, "cash", "250").balanceAfter).toBe(-50);
  for (const invalid of ["", "-1", "2.777"]) expect(paymentSummary(0, 20, "cash", invalid).balanceAfter).toBeNull();
  expect([-50, 0, 50].map(balanceLabel)).toEqual(["Advance Balance", "Paid in Full", "Balance Due"]);
});

test("names must match after case and spacing normalization", () => {
  expect(customerNameKey("  Ajay   Singh ")).toBe(customerNameKey("ajay singh"));
  expect(customerNameKey("Ajay")).not.toBe(customerNameKey("Ajay Singh"));
});

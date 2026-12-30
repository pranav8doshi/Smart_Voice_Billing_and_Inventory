import { expect, it } from "vitest";
import { editPricing, savedDiscount } from "./billEdit";

const line = { mrp: "450", discount: "0", price: "450" };

it("recalculates a net price and retains the discount when MRP changes", () => {
  const reduced = editPricing(line, "discount", "12.5");
  expect(reduced.price).toBe("393.75");
  expect(editPricing(reduced, "mrp", "500").price).toBe("437.50");
  expect(editPricing(reduced, "discount", "").price).toBe("450.00");
  expect(editPricing(reduced, "discount", "101").price).toBe("");
  expect(editPricing(reduced, "discount", "100").price).toBe("0.00");
});

it("preserves exact discounts on low prices and direct prices on high MRPs", () => {
  const tiny = editPricing({ ...line, mrp: "1" }, "discount", "12.5");
  expect(tiny.price).toBe("0.88");
  expect(savedDiscount(tiny)).toBe(12.5);
  const direct = editPricing({ ...line, mrp: "10000" }, "price", "9500.01");
  expect(direct.discount).toBe("5");
  expect(savedDiscount(direct)).toBeNull();
});

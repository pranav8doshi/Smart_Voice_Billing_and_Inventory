import { expect, it } from "vitest";
import { resolvePurchaseLines, type ScannedLine } from "@/lib/matching/purchase";
import { normalizeEstimateLine } from "./estimate";

const line: ScannedLine = {
  line_text: "SPRING (D6)", description: "SPRING\n(D6)", part_number: "AB1234\n000S",
  qty: 10, mrp: 45, discount_pct: 20, amount: 360, rate: 0, brand: "",
  confidence: "high", alternatives: [], item_id: 0,
};

it("joins wrapped estimate codes, preserving the model and checking the amount", () => {
  const lines = [line, { ...line, qty: 5, part_number: "" }].map(l => normalizeEstimateLine(l, "item_code"));
  const [clear, changed] = resolvePurchaseLines(lines, [], []);
  expect(clear).toMatchObject({ part_number: "AB1234000S", description: "SPRING (D6)", rate: 36, checked: true });
  expect(changed).toMatchObject({ part_number: "", checked: false });
  expect(changed.review_reason).toContain("printed amount");
});

it("uses the first description code on rack estimates and never the rack location", () => {
  const rack = { ...line, description: "(ABC 048)(KIT-3) CHAIN\n/ STAR", part_number: "K-186",
    mrp: 921, discount_pct: 32, qty: 2, amount: 1252.56 };
  const [item] = resolvePurchaseLines([normalizeEstimateLine(rack, "rack")], [], []);
  expect(item).toMatchObject({ part_number: "ABC 048", description: "(KIT-3) CHAIN / STAR", rate: 626.28, checked: true });
  expect(normalizeEstimateLine({ ...rack, description: "CHAIN" }, "rack").part_number).toBe("");
  expect(normalizeEstimateLine(rack, "other")).toBe(rack);
});

import { describe, expect, it } from "vitest";
import { codeKeyFor, normPartNo, purchaseRow, purchaseSummary, resolvePurchaseLines, type PurchaseCatalogItem, type ScannedLine } from "./purchase";

const catalog: PurchaseCatalogItem[] = [
  { id: 20, brand: "Hero", description: "Rear Brake Cable", vehicle_models: ["PLEASURE"], part_number: "43450ktp900s" },
  { id: 22, brand: "Hero", description: "Petrol Pipe", vehicle_models: ["ALL"], part_number: "17681KWA940S" },
  { id: 234, brand: "Apollo", description: "Tube Type R1", vehicle_models: ["ALL"], part_number: "3.OO-18" },
  { id: 235, brand: "Apollo", description: "Tubeless R1", vehicle_models: ["ALL"], part_number: "3.OO-18" },
];
const line = (p: Partial<ScannedLine>): ScannedLine => ({
  line_text: "x", part_number: "", description: "", brand: "", qty: 1, rate: 0, amount: 0,
  item_id: 0, confidence: "medium", alternatives: [], ...p,
});

describe("normPartNo / codeKeyFor", () => {
  it("normalizes part numbers and prefers them as the memory key", () => {
    expect(normPartNo("43450-KTP-900S ")).toBe("43450ktp900s");
    expect(codeKeyFor({ part_number: "43450-KTP-900S", description: "brk cbl", brand: "" })).toBe("pn:43450ktp900s");
    expect(codeKeyFor({ part_number: "", description: "Petrol Pipe", brand: "Hero" })).toBe("tx:hero petrol pipe");
  });
});

describe("resolvePurchaseLines", () => {
  it("requires review for a conflicting supplier mapping and preserves the catalog name", () => {
    const [row] = resolvePurchaseLines([line({ part_number: "X1", description: "Different product" })],
      catalog, [{ code_key: "pn:x1", item_id: 22, confirmations: 4 }]);
    expect(row.checked).toBe(false);
    expect(row.review_reason).toContain("differ");
    expect(purchaseRow(row, "ai_correct")).not.toHaveProperty("description");
  });
  it("keeps changed or unclear photo rows unchecked even after exact catalog matches", () => {
    const rows = resolvePurchaseLines([
      line({ description: "Petrol Pipe", qty: 6, review_reason: "Printed 6 overwritten with 5" }),
      line({ part_number: "43450-KTP-900S", review_reason: "Crossed out" }),
      line({ description: "Cable", mrp: 99, qty: 0 }),
    ], catalog, []);
    expect(rows[0]).toMatchObject({ item_id: 22, review_reason: "Printed 6 overwritten with 5" });
    expect(rows[1].item_id).toBe(20);
    expect(purchaseSummary(rows).units).toBe(0);
  });

  it("stages new parts with name and MRP and leaves incomplete or ambiguous lines unselected", () => {
    const rows = resolvePurchaseLines([
      line({ description: "New part", mrp: 100 }), line({ description: "Missing price" }),
      line({ mrp: 80 }), line({ part_number: "3.OO-18", description: "Tyre", mrp: 300 }),
    ], catalog, []);
    expect(rows.map(r => r.checked)).toEqual([true, false, false, false]);
    expect(rows[0].item_id).toBeNull();
    expect(rows[3].match).toBe("ambiguous");
  });

  it("sums selected rows for the same part, keeping their individual rates and corrected codes", () => {
    const rows = resolvePurchaseLines([
      line({ description: "Cable", part_number: "A-01", qty: 2, mrp: 100, discount_pct: 10 }),
      line({ description: "Cable", part_number: "B01", qty: 3, mrp: 115.10, discount_pct: 0 }),
      line({ description: "Petrol Pipe", qty: 7, rate: 40 }),
    ], catalog, []);
    rows[0].part_number = "B-01";
    rows[2].checked = false;
    expect(purchaseSummary(rows)).toEqual({ quantities: new Map([["pn:b01", 5]]), total: 525.30, units: 5 });
    expect(purchaseRow(rows[0], "ai_edited")).toMatchObject({
      part_number: "B-01", supplier_code: "B-01", code_key: "pn:b01", rate: 90, item_id: null,
    });
    expect(rows[1].rate).toBe(115.10);
  });

  it("keeps printed fields and computes buying rate separately, including zero discounts", () => {
    const [a, b] = resolvePurchaseLines([
      line({ description: "Petrol Pipe", mrp: 2400, discount_pct: 15.25, qty: 4, rate: 2400 }),
      line({ description: "New Pipe", part_number: "X-888", mrp: 415, discount_pct: 0 }),
    ], catalog, []);
    expect(a).toMatchObject({ item_id: 22, description: "Petrol Pipe", part_number: "", match: "description",
      mrp: 2400, discount_pct: 15.25, rate: 2034, qty: 4 });
    expect(b).toMatchObject({ item_id: null, part_number: "X-888", rate: 415, discount_pct: 0 });
  });

  it("requires review for ambiguous part numbers or names without a supplier mapping", () => {
    const [a, b] = resolvePurchaseLines([line({ part_number: "3.OO-18" }), line({ description: "Petrol Pipe" })],
      [...catalog, { ...catalog[1], id: 26 }], []);
    expect(a).toMatchObject({ item_id: null, match: "ambiguous", alternatives: [234, 235] });
    expect(b).toMatchObject({ item_id: null, match: "ambiguous", alternatives: [22, 26] });
  });

  it("a unique printed part number wins over the AI's pick", () => {
    const [r] = resolvePurchaseLines([line({ part_number: "43450-KTP-900S", item_id: 22, qty: 5, rate: 180 })], catalog, []);
    expect(r).toMatchObject({ item_id: 20, match: "part_number", confidence: "high", checked: true, qty: 5, rate: 180 });
    expect(r.alternatives).toContain(22);
  });

  it("repeated part numbers (tyre sizes) don't auto-match", () => {
    const [r] = resolvePurchaseLines([line({ part_number: "3.00-18", item_id: 235, confidence: "medium" })], catalog, []);
    expect(r).toMatchObject({ item_id: 235, match: "ai" });
  });

  it("uses this supplier's learned code when there is no part number", () => {
    const [r] = resolvePurchaseLines(
      [line({ description: "Petrol Pipe", brand: "Hero", item_id: 0 })], catalog,
      [{ code_key: "tx:hero petrol pipe", item_id: 22, confirmations: 2 }],
    );
    expect(r).toMatchObject({ item_id: 22, match: "supplier_code", checked: true });
  });

  it("drops invented ids; offers AI alternative unticked; derives rate from amount", () => {
    const [a, b] = resolvePurchaseLines([
      line({ item_id: 999 }),
      line({ item_id: 0, alternatives: [22], qty: 4, amount: 80 }),
    ], catalog, []);
    expect(a).toMatchObject({ item_id: null, match: "none", checked: false });
    expect(b).toMatchObject({ item_id: 22, checked: false, rate: 20 });
  });
});

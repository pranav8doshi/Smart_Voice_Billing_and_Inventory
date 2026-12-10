import { describe, expect, it } from "vitest";
import { codeKeyFor, normPartNo, resolvePurchaseLines, type PurchaseCatalogItem, type ScannedLine } from "./purchase";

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

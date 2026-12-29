import { expect, it } from "vitest";
import { purchaseRow, resolvePurchaseLines, type ScannedLine } from "@/lib/matching/purchase";
import { normalizeEstimateLine } from "./estimate";

const line: ScannedLine = {
  line_text: "SPRING (D6)", description: "SPRING\n(D6)", part_number: "AB1234\n000S",
  qty: 10, mrp: 45, discount_pct: 20, amount: 360, rate: 0, brand: "",
  confidence: "high", alternatives: [], item_id: 0,
};

it("keeps Ruby Sales' left Part No through rack misclassification, matching and purchase submission", () => {
  const row = { ...line, description: "Head Chain Tensioner Sp 125", part_number: "14561-K0N-D01",
    line_text: "6 | 14561-K0N-D01 | Head Chain Tensioner Sp 125 | 87149990 | 18% | | D6C1 | 1 NOS" };
  const normalized = normalizeEstimateLine(row, "rack", "Ruby Sales Corporation");
  const [draft] = resolvePurchaseLines([normalized], [{id:42, part_number:"14561K0ND01",
    description:"Tensioner", brand:"Honda", vehicle_models:[]}], []);
  expect(draft).toMatchObject({ item_id:42, match:"part_number" });
  expect(purchaseRow(draft, "ai_correct").part_number).toBe("14561-K0N-D01");
});

it("recovers a printed part with its suffix and flags missing or conflicting Ruby codes", () => {
  const row = { ...line, part_number:"", line_text:"2 11360-KSP-860 - S Cover Comp L 87141090 18% G4C4" };
  const read = (part_number:string, line_text = row.line_text) =>
    normalizeEstimateLine({ ...row, part_number, line_text }, "other", "RUBY SALES CORPORATION");
  expect(read("").part_number).toBe("11360-KSP-860 - S");
  expect(read("11360-KSP-860").review_reason).toBeTruthy();
  for (const wrong of ["", "G4C4", "87141090"]) {
    const [draft] = resolvePurchaseLines([read(wrong,"2 Cover Comp L 87141090 18% G4C4")],[],[]);
    expect(draft).toMatchObject({part_number:"",checked:false});
    expect(draft.review_reason).toContain("Part No");
  }
});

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

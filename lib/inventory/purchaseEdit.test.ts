import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EditPurchase, PurchaseDetails } from "@/components/PurchaseDetails";
import { correctedRow, savedLines, stockChanges, type Purchase } from "./purchaseEdit";

const line = { id: 1, item_id: 55, description: "Lever", part_number: null, qty: 3, rate: 0,
  mrp: 60, discount_pct: 100, source: "ai_correct" as const, supplier_code: "Lever", code_key: "tx:hero lever" };
const bill: Purchase = {
  id: 9, invoice_date: null, invoice_no: null, supplier_name: "Auto", total: 0, bill_total: 0,
  source: "scan", revision: 0, created_at: "", updated_cost: false, cancelled_at: null, file_paths: [],
  purchase_items: [line, { ...line, id: 2, qty: 7, mrp: 80 }],
};

it("keeps deleted products in purchase history without recreating them", () => {
  const historical = { ...bill, purchase_items: [{ ...line, item_id: null }] };
  const lines = savedLines(historical);
  expect(stockChanges(historical, lines).size).toBe(0);
  expect(stockChanges(historical, []).size).toBe(0);
  expect(correctedRow(lines[0], historical)).toEqual({history_id: 1});
});

it("prefills the editor and keeps cancelled bills read-only", () => {
  const editor = renderToStaticMarkup(createElement(EditPurchase, {
    bill: { ...bill, invoice_date: "2026-09-08" }, onSaved() {}, onDiscard() {},
  }));
  expect(editor).toContain("Save changes");
  expect(editor).toContain('value="08/09/2026"');
  expect(editor).toContain('aria-label="Part name, line 1" value="Lever"');
  expect(editor).toContain('aria-label="MRP, line 2" value="80"');
  expect(editor).toContain("Stock quantities will stay the same");
  const render = (value: Purchase) => renderToStaticMarkup(createElement(PurchaseDetails, {
    bill: value, onEdit() {}, onCancelled() {},
  }));
  expect(render(bill)).toContain("Edit bill");
  expect(render(bill)).toContain("-10 pcs");
  const cancelled = render({ ...bill, cancelled_at: "2026-12-21T00:00:00Z", revision: 1 });
  expect(cancelled).toContain("Change history");
  expect(cancelled).not.toMatch(/Edit bill|Cancel bill/);
});

it("round-trips printed fields and supplier memory even when the original brand is unavailable", () => {
  const [first, second] = savedLines(bill);
  expect(correctedRow(first, bill)).toMatchObject({ description: "Lever", part_number: "", rate: 0, mrp: 60,
    discount_pct: 100, code_key: "tx:hero lever", source: "ai_correct" });
  expect(correctedRow({ ...second, part_number: "XX-20" }, bill)).toMatchObject({
    code_key: "pn:xx20", source: "ai_edited", part_number: "XX-20", mrp: 80,
  });
});

it("previews net changes for repeated, unchecked, replaced, removed and new parts", () => {
  const [a, b] = savedLines(bill);
  expect(stockChanges(bill, [a, b]).get("id:55")?.delta).toBe(0);
  expect(stockChanges(bill, [{ ...a, qty: 12 }, { ...b, checked: false }]).get("id:55")?.delta).toBe(2);
  const changes = stockChanges(bill, [{ ...a, item_id: 77 }, { ...b, item_id: null, part_number: "BR-1" }]);
  expect([...changes].map(([key, value]) => [key, value.delta])).toEqual([["id:55", -10], ["id:77", 3], ["pn:br1", 7]]);
  expect(stockChanges(bill, []).get("id:55")?.delta).toBe(-10);
});

it("keeps typed bills editable without teaching supplier aliases from manual names", () => {
  const manual: Purchase = { ...bill, source: "manual", purchase_items: [
    { ...line, source: "manual", supplier_code: null, code_key: null, mrp: null, discount_pct: null, rate: null },
  ] };
  const [draft] = savedLines(manual);
  expect(correctedRow({ ...draft, description: "Lever L", mrp: 50, discount_pct: 10, rate: 45 }, manual))
    .toMatchObject({ source: "manual", code_key: "", description: "Lever L", mrp: 50, discount_pct: 10, rate: 45 });
});

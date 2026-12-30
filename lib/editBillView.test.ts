import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { EditBill } from "@/components/bill/EditBill";
import { useBillGrid } from "@/lib/useIsDesktop";

vi.mock("@/lib/useIsDesktop", () => ({ useBillGrid: vi.fn() }));
vi.mock("@/components/AuthProvider", () => ({ useAuth: () => ({ profile: { role: "owner" } }) }));

function render(grid: boolean) {
  vi.mocked(useBillGrid).mockReturnValue(grid);
  return renderToStaticMarkup(createElement(EditBill, {
    bill: {
      id: 9, bill_date: "2026-12-30", created_at: "2026-12-30", payment_mode: "cash", total: 180,
      customer_name: "Buyer", customer_phone: null,
      bill_items: [{ id: 8, item_id: 4, description: "Lever", part_number: "L1", qty: 2, mrp: 100,
        unit_price: 90, line_total: 180, items: { brand: "Hero", qty: 12, part_number: "L1", mrp: 140, vehicle_models: ["HF"] } }],
    },
    cancel: vi.fn(), saved: vi.fn(),
  }));
}

it("uses the billing grid with historical prices on tablets and laptops", () => {
  const html = render(true);
  for (const text of ["bill-grid", "bill-item-entry", "Part Number", "Payment Summary", "Save (F10)", "Hero", "30/12/2026"]) {
    expect(html).toContain(text);
  }
  for (const [cell, value] of [["qty","2"], ["rate","100"], ["disc","10"], ["net","90"]]) {
    expect(html).toMatch(new RegExp('data-cell="' + cell + '"[^>]*value="' + value + '"'));
  }
});

it("keeps mobile cards and the native date field", () => {
  const html = render(false);
  expect(html).toContain("Quantity of Lever");
  expect(html).toContain('value="2026-12-30"');
  expect(html).not.toContain("bill-grid");
});

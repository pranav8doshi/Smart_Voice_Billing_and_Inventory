import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Nav } from "@/components/Nav";
import { AppHeader } from "@/components/AppHeader";
import { PreviousBalance } from "@/components/bill/PaymentSummary";
import CustomersPage from "@/app/customers/page";
import PurchasesPage from "@/app/inventory/purchases/page";
import BulkStockPage from "@/app/inventory/bulk/page";
import { PurchaseTable } from "@/components/PurchaseTable";
import { savedLines, type Purchase } from "@/lib/inventory/purchaseEdit";

const viewer = vi.hoisted(() => ({ role: "owner" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/inventory/purchase", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/AuthProvider", () => ({
  useAuth: () => ({ profile: { role: viewer.role, user_id: "test", name: "Operator" }, session: { user: {} } }),
}));
vi.mock("@/lib/useSearch", () => ({
  useSearch: () => ({ loading: false, rows: [{ id: 1, name: "Buyer", balance: 50, archived: false }] }),
}));
vi.mock("@/lib/inventory/useStockRows", () => ({
  useStockRows: () => ({ rows: [{ id: 1, brand: "Test", description: "Lever", qty: 2, search_text: "lever", vehicle_models: [] }] }),
}));

it.each(["owner", "staff"])("keeps navigation and customer actions appropriate for %s", role => {
  viewer.role = role;
  const owner = role === "owner";
  const nav = renderToStaticMarkup(createElement(Nav));
  const header = renderToStaticMarkup(createElement(AppHeader));
  const directory = renderToStaticMarkup(createElement(CustomersPage));
  expect(nav).not.toMatch(/Shortcuts|Manage Team|Excel import|Keyboard bill/);
  expect(nav.includes("Supplier Bills")).toBe(owner);
  expect(nav.includes("Dashboard")).toBe(owner);
  expect(header.includes("Manage Team")).toBe(owner);
  expect(directory.includes("Manage")).toBe(owner);
  expect(directory).toContain("More options for Buyer");
  expect(directory).not.toMatch(/WhatsApp|Delete/);
  expect(nav.includes('href="/suppliers"')).toBe(owner);
  expect(directory).toContain("Edit");
  expect(directory).toContain("50.00");
});

it("shows automatic balances until an owner edits them", () => {
  const render = (isOwner: boolean, prevOverride: string | null) => renderToStaticMarkup(createElement(PreviousBalance, {
    bill: { isOwner, prevBalance: 27, prevOverride, setPrevOverride: vi.fn(), busy: false, processing: false,
      submitted: false, lookupMessage: "" },
  }));
  expect(render(true, null)).toContain("Edit previous balance");
  expect(render(true, null)).not.toContain("<input");
  expect(render(true, "13")).toContain('value="13"');
  expect(render(true, "13")).toContain("Reset");
  expect(render(false, "13")).toContain("27.00");
  expect(render(false, "13")).not.toMatch(/<input|<button/);
});

it("offers both stock modes and the quantity controls in the same editor", () => {
  viewer.role = "owner";
  const html = renderToStaticMarkup(createElement(BulkStockPage));
  for (const label of ["Set counted qty", "Add received qty", "Decrease count", "Increase count", "Save all"]) {
    expect(html).toContain(label);
  }
});

it("starts with cancelled bills hidden and one exclusion control for an existing line", () => {
  viewer.role = "owner";
  const html = renderToStaticMarkup(createElement(PurchasesPage));
  expect(html).toContain("New Bill");
  expect(html).toContain("Show cancelled");
  expect(html).not.toContain('checked=""');
  const bill: Purchase = { id: 1, supplier_name: "Shop", invoice_no: null, invoice_date: null, revision: 0, total: 50,
    bill_total: 50, source: "manual", created_at: "", cancelled_at: null, updated_cost: false, file_paths: [],
    purchase_items: [{ id: 1, item_id: 1, description: "Lever", part_number: null, qty: 1, rate: 50, mrp: null,
      discount_pct: null, supplier_code: null, code_key: null, source: "manual" }] };
  const table = renderToStaticMarkup(createElement(PurchaseTable, {
    lines: savedLines(bill).map(line => ({ ...line, edited: false })), editing: true,
    items: new Map(), quantities: new Map(), update: vi.fn(), choose: vi.fn(), remove: vi.fn(),
  }));
  expect(table).toContain("Include line 1");
  expect(table).not.toContain("Remove line 1");
});

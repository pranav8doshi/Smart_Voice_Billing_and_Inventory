import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import BulkStockPage from "@/app/inventory/bulk/page";
import { StockItemAction } from "@/components/StockItemAction";

vi.mock("@/components/Nav", () => ({ OwnerOnly: ({ children }: { children: ReactNode }) => children }));

it("renders the laptop delete action as a labelled icon without visible text", () => {
  const html = renderToStaticMarkup(createElement(StockItemAction, {
    item: { id: 5, description: "Cable", brand: "Hero", part_number: "C1", vehicle_models: [], qty: 2 },
    compact: true, disabled: false, setBusy() {}, onError() {}, onSaved() {},
  }));
  expect(html).toContain('aria-label="Delete ');
  expect(html).toContain("<svg");
  expect(html).not.toContain(">Delete");
});
vi.mock("@/lib/inventory/useStockRows", () => ({
  useStockRows: () => ({
    rows: [{ id: 5, description: "Cable", brand: "Hero", part_number: "C1", vehicle_models: [],
      qty: 2, mrp: 100, min_qty: 1, search_text: "hero cable" }],
  }),
}));

it("places permanent deletion immediately after the edit pencil on the bulk stock row", () => {
  const html = renderToStaticMarkup(createElement(BulkStockPage));
  const buttons = [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(match => match[1]);
  expect(buttons.slice(-2)).toEqual(["Edit all details of Hero Cable", expect.stringMatching(/^Delete .*Cable.*C1/)]);
  expect(html).toContain('title="Permanently delete item"');
});

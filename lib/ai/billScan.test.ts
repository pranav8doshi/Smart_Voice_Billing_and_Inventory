import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scanSupplierBill } from "./billScan";
import { resolvePurchaseLines } from "@/lib/matching/purchase";

const create = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@google/genai", () => ({ GoogleGenAI: class { interactions = { create }; } }));

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test");
  create.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

const photos = [1, 2, 3].map(n => ({ mime: "image/jpeg", data: Uint8Array.of(n) }));
const row = { line_text: "Chain", description: "Chain", brand: "", part_number: "A1",
  qty: 2, mrp: 50, rate: 50, amount: 100, discount_pct: null, item_id: 0, confidence: "high", alternatives: [] };
function page(overrides = {}) {
  return { output_text: JSON.stringify({ supplier_name: "", invoice_no: "", invoice_date: "",
    bill_total: 0, lines: [row], ...overrides }) };
}

it("reads three separate photos, preserving upload order, repeated parts and a single final total", async () => {
  create.mockResolvedValueOnce(page({ supplier_name: "Ruby Sales Corporation", invoice_no: "S123", bill_total: 100 }))
    .mockResolvedValueOnce(page({ invoice_date: "2026-12-16", estimate_layout: "rack",
      lines: [{ ...row, part_number: "14561-K0N-D01", description: "Tensioner" }, row] }))
    .mockResolvedValueOnce(page({ bill_total: 400 }));
  const result = await scanSupplierBill(photos, [], "");
  expect(create).toHaveBeenCalledTimes(3);
  for (const [i, [request]] of create.mock.calls.entries()) {
    expect(request.input.filter((p: {type:string}) => p.type === "image"))
      .toEqual([expect.objectContaining({ data: Buffer.from(photos[i].data).toString("base64") })]);
  }
  expect(result).toMatchObject({ supplier_name: "Ruby Sales Corporation", invoice_no: "S123",
    invoice_date: "2026-12-16", bill_total: 400, page_counts: [1, 2, 1] });
  expect(result.lines.map(l => l.description)).toEqual(["Chain", "Tensioner", "Chain", "Chain"]);
  expect(result.lines[1].part_number).toBe("14561-K0N-D01");
  expect(resolvePurchaseLines(result.lines, [], [])[2]).toMatchObject({checked:false, review_reason: expect.stringContaining("repeat")});
  expect(resolvePurchaseLines(result.lines, [], []).map(l => l.key)).toEqual(["l0", "l1", "l2", "l3"]);
});

it("blocks duplicate photos and inconsistent invoices before review", async () => {
  await expect(scanSupplierBill([photos[0],photos[0]], [], "")).rejects.toThrow(/twice/);
  expect(create).not.toHaveBeenCalled();
  create.mockResolvedValueOnce(page({invoice_no:"A-1"})).mockResolvedValueOnce(page({invoice_no:"B-1"}));
  await expect(scanSupplierBill(photos.slice(0,2), [], "")).rejects.toThrow(/different invoice/);
});

it("retries only the missing photo and never substitutes the first subtotal", async () => {
  create.mockResolvedValueOnce(page({ bill_total: 100 })).mockResolvedValueOnce(page({ lines: [] }))
    .mockResolvedValueOnce(page());
  const result = await scanSupplierBill(photos.slice(0, 2), [], "");
  expect(result).toMatchObject({ page_counts: [1, 1], bill_total: 0 });
  expect(create).toHaveBeenCalledTimes(3);
});

it("rejects the whole draft if page two fails twice", async () => {
  create.mockResolvedValueOnce(page()).mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValueOnce(page()).mockResolvedValueOnce(page({ lines: [] }));
  await expect(scanSupplierBill(photos, [], "")).rejects.toThrow(/page 2/i);
  expect(create).toHaveBeenCalledTimes(4);
});

it("keeps a clearly identified totals-only last page visible for review", async () => {
  create.mockResolvedValueOnce(page()).mockResolvedValueOnce(page({ summary_only: true, lines: [], bill_total: 118 }));
  expect(await scanSupplierBill(photos.slice(0, 2), [], "")).toMatchObject({ page_counts: [1, 0], bill_total: 118 });
});

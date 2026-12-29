import { describe, expect, it } from "vitest";
import { buildChanges, type BulkEdit, type BulkRow } from "./bulk";

const rows: BulkRow[] = [
  { id: 18, brand: "Hero", description: "Wheel Bearing", part_number: "6301", mrp: 105, qty: 3, min_qty: 2 },
  { id: 20, brand: "Hero", description: "Rear Brake Cable", part_number: "43450ktp900s", mrp: 220, qty: 0, min_qty: 2 },
];
const byId = new Map(rows.map((r) => [r.id, r]));

describe("buildChanges", () => {
  it.each(["-1", "1.5", "", " ", "NaN", "2147483648"])("rejects invalid quantities %j", count => {
    const result = buildChanges(new Map([[18, { count }]]), byId);
    expect(result.list).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });

  it("skips no-ops and builds set/add/min/price changes", () => {
    const edits = new Map<number, BulkEdit>([
      [18, { count: "3", min: "2" }], // same as current → nothing
      [20, { add: "5", price: "230" }],
    ]);
    expect(buildChanges(edits, byId)).toEqual({ list: [{ item_id: 20, add_qty: 5, mrp: 230 }], errors: [] });
  });

  it("counted qty of 0 is a real change", () => {
    expect(buildChanges(new Map([[18, { count: "0" }]]), byId).list).toEqual([{ item_id: 18, set_qty: 0, expected_qty: 3 }]);
  });

  it("flags rows with both counted and received qty", () => {
    const bad = buildChanges(new Map([[18, { count: "4", add: "1" }]]), byId);
    expect(bad.list).toEqual([]);
    expect(bad.errors[0]).toMatch(/either counted or received/);
  });
});

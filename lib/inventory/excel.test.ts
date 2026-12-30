import { describe, expect, it } from "vitest";
import { parseSheet, planStockAdd, planStockFileUpdate, plansToOps, stockFileRows, type ItemRecord } from "./excel";

const items: ItemRecord[] = [
  { id: 18, brand: "Hero", part_number: "6301", vehicle_models: ["ALL"], description: "Front And Rear Wheel Bearing", category: "bearing",
    qty: 3, min_qty: 2, mrp: 105, cost_price: 84, discount_pct: 20, rack_location: null, keywords: "" },
  { id: 22, brand: "Hero", part_number: "17681KWA940S", vehicle_models: ["ALL"], description: "Petrol Pipe", category: "fuel",
    qty: 0, min_qty: 2, mrp: 17, cost_price: 17, discount_pct: 0, rack_location: null, keywords: "" },
  { id: 234, brand: "Apollo", part_number: "3.OO-18", vehicle_models: ["ALL"], description: "Tube Type R1", category: "tyre",
    qty: 1, min_qty: 1, mrp: 1550, cost_price: 1550, discount_pct: 0, rack_location: null, keywords: "" },
  { id: 235, brand: "Apollo", part_number: "3.OO-18", vehicle_models: ["ALL"], description: "Tubeless R1", category: "tyre",
    qty: 1, min_qty: 1, mrp: 1517, cost_price: 1517, discount_pct: 0, rack_location: null, keywords: "" },
];

describe("parseSheet", () => {
  it("omits stock status and ignores it in older spreadsheets", () => {
    const rows = stockFileRows(items);
    expect(rows[0]).not.toContain("Active (Yes/No)");
    const old = rows.map((row, i) => [...row, i ? "No" : "Active (Yes/No)"]);
    const { records, errors } = parseSheet(old);
    expect(errors).toEqual([]);
    expect(planStockFileUpdate(records, items)).toEqual({ plans: [], errors: [] });
  });

  it("finds the header (any position, alias names) and types cells", () => {
    const { records, errors, columns } = parseSheet([
      ["My shop stock"],
      ["Company", "Part No", "Item Name", "Qty", "Selling Price"],
      ["Hero", "6301", "Front and rear wheel bearing", "10", "₹1,050"],
      [],
      ["Hero", "", "Petrol Pipe", "abc", 17],
    ]);
    expect(columns).toEqual(["brand", "part_number", "description", "qty", "mrp"]);
    expect(records).toEqual([{ rowNo: 3, brand: "Hero", part_number: "6301", description: "Front and rear wheel bearing", qty: 10, mrp: 1050 }]);
    expect(errors).toEqual([{ rowNo: 5, message: '"abc" is not a valid Quantity' }]);
  });

  it("round-trips the downloaded stock file with no changes", () => {
    const { records } = parseSheet(stockFileRows(items));
    expect(planStockFileUpdate(records, items)).toEqual({ plans: [], errors: [] });
  });
});

describe("planStockFileUpdate", () => {
  it("shows only changed cells; blank keeps; no-ID rows become new items; unknown IDs are errors", () => {
    const rows = stockFileRows(items);
    rows[1][6] = 7;                      // id 18 quantity 3 → 7
    rows[1][8] = 110;                    // id 18 MRP 105 → 110
    rows[2][2] = null;                   // id 22 part number blank → keep
    rows.push([null, "NGK", "CR7HSA", "Spark Plug", "ALL", null, 12, 2, 120, 80, null, "A1", null, "Yes"]);
    rows.push([999, "X", "", "Ghost", "", null, 1, 1, 1, null, null, null, null, "Yes"]);
    const { records } = parseSheet(rows);
    const { plans, errors } = planStockFileUpdate(records, items);
    expect(plans).toEqual([
      { op: "update", rowNo: 2, id: 18, label: "Hero Front And Rear Wheel Bearing",
        changes: [{ field: "mrp", label: "MRP", from: 105, to: 110 }], qty: { from: 3, to: 7 } },
      { op: "create", rowNo: 6, label: "NGK Spark Plug", qty: 12, fields: expect.objectContaining({ brand: "NGK", mrp: 120, rack_location: "A1" }) },
    ]);
    expect(errors[0].message).toMatch(/ID 999 doesn't exist/);
    const ops = plansToOps(plans);
    expect(ops[0]).toEqual({ op: "update", id: 18, fields: { mrp: 110 }, set_qty: 7, expected_qty: 3 });
    expect(ops[1]).toMatchObject({ op: "create", qty: 12, fields: { brand_norm: "ngk", description_norm: "spark plug" } });
  });
});

describe("planStockAdd", () => {
  it("adds to existing (by ID, part no, or brand+description), sums duplicates, creates new, flags ambiguous", () => {
    const { records } = parseSheet([
      ["Brand", "Part Number", "Description", "Quantity", "MRP", "Cost Price"],
      ["Hero", "6301", "anything", 5, "", ""],                    // part no → 18
      ["hero", "", "PETROL PIPE", 10, 18, 15],                    // brand+desc → 22
      ["Hero", "17681-KWA-940S", "", 2, "", ""],                  // part no (dashes) → 22, summed
      ["NGK", "CR7HSA", "Spark Plug", 12, 120, 80],               // new
      ["Apollo", "3.OO-18", "", 1, "", ""],                       // part no shared by 2 → ambiguous
      ["Bosch", "", "Horn", 0, 300, ""],                          // qty 0 → error
    ]);
    const { plans, errors } = planStockAdd(records, items, { updatePrices: true });
    expect(plans).toEqual([
      { op: "add", rowNo: 2, id: 18, label: "Hero Front And Rear Wheel Bearing", addQty: 5, fromQty: 3, changes: [] },
      { op: "add", rowNo: 3, id: 22, label: "Hero Petrol Pipe", addQty: 12, fromQty: 0, changes: [
        { field: "mrp", label: "MRP", from: 17, to: 18 },
        { field: "cost_price", label: "Cost Price", from: 17, to: 15 }] },
      { op: "create", rowNo: 5, label: "NGK Spark Plug", qty: 12, fields: expect.objectContaining({ part_number: "CR7HSA" }) },
    ]);
    expect(errors.map((e) => e.rowNo)).toEqual([6, 7]);
    expect(planStockAdd(records, items, { updatePrices: false }).plans[1]).toMatchObject({ changes: [] });
  });
});

describe("real .xlsx round trip (write-excel-file → read-excel-file)", () => {
  it("downloaded stock file reads back with no changes, and an edit is detected", async () => {
    const { default: writeXlsxFile } = await import("write-excel-file/node");
    const { readSheet } = await import("read-excel-file/node");
    const rows = stockFileRows(items);
    const buf = Buffer.from(await writeXlsxFile(rows, { sheet: "Stock" }).toArrayBuffer());
    const back = (await readSheet(buf)) as unknown[][];
    const { records, errors } = parseSheet(back);
    expect(errors).toEqual([]);
    expect(planStockFileUpdate(records, items)).toEqual({ plans: [], errors: [] });

    rows[2][6] = 25; // Petrol Pipe quantity 0 → 25
    const buf2 = Buffer.from(await writeXlsxFile(rows, { sheet: "Stock" }).toArrayBuffer());
    const { records: r2 } = parseSheet((await readSheet(buf2)) as unknown[][]);
    const { plans } = planStockFileUpdate(r2, items);
    expect(plans).toEqual([{ op: "update", rowNo: 3, id: 22, label: "Hero Petrol Pipe", changes: [], qty: { from: 0, to: 25 } }]);
  });
});

it.each([["Discount %", 101], ["MRP", 1.234], ["Qty", 2147483648], ["Cost Price", 100000000]])(
  "blocks out-of-range %s in Excel and grid edits", (field, value) => {
    const result = parseSheet([[field], [value]]);
    expect(result.errors).toHaveLength(1);
    expect(result.records).toHaveLength(0);
  });

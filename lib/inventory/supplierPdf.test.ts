import { describe, expect, it } from "vitest";
import { parseSupplierRows } from "./supplierPdf";

// Use synthetic cells so CI exercises the layouts without any private invoices.
function row(...cells: [number, string][]) {
  return cells.map(([x, text]) => ({ x, text, y: 0 }));
}

describe("supplier PDF tables", () => {
  it.each(["B/N", "P/N"])("reads %s and Price, excluding the taxable rate and GST", (column) => {
    const parsed = parseSupplierRows([
      row([20, "SHIV AUTO AGENCY"], [250, "Invoice No. :A-7 Invoice Date : 01-01-2026"]),
      row([40, column], [72, "Description Of Goods"], [260, "HSN/SAC GST"], [335, "Billed"], [410, "Price Disc Taxable Rate"]),
      row([20, "1)"], [38, "AB 12"], [72, "BRAKE"], [260, "87141090 18%"], [345, "2 PCS 236.00 50% 100.00 200.00"]),
      row([72, "CABLE"]),
      row([345, "2"], [530, "200.00"]),
      row([200, "CGST @ 9%"], [530, "18.00"]),
      row([200, "SGST @ 9%"], [530, "18.00"]),
      row([445, "Grand Total"], [530, "236.00"]),
    ]);
    expect(parsed?.lines[0]).toMatchObject({ description: "BRAKE CABLE", part_number: "AB 12", qty: 2, mrp: 236, discount_pct: 50, rate: 118 });
  });

  it("leaves missing NS part numbers blank and joins description continuations", () => {
    const parsed = parseSupplierRows([
      row([30, "NEW SHIV AUTOMOBILE (CTC)"]), row([270, "NS/7/26/27 02-Dec-26"]),
      row([56, "Description of Goods"], [160, "HSN/SAC"], [218, "Part No."], [270, "Quantity"], [330, "Rate per Disc. %"]),
      row([40, "1"], [51, "LOCK"], [158, "87141090"], [280, "2 NOS 1,000.00 NOS 15.25 % 1,695.00"]),
      row([51, "ASSEMBLY"]), row([130, "Total"], [280, "2 NOS"], [450, "1,695.00"]),
    ]);
    expect(parsed?.lines[0]).toMatchObject({ description: "LOCK ASSEMBLY", part_number: "", qty: 2, mrp: 1000, discount_pct: 15.25 });
  });

  it("checks the net price, unit count and rounded total before accepting a Shiva estimate", () => {
    const estimate = (net: number, qty: number, total: number) => parseSupplierRows([
      row([200, "ESTIMATE"]), row([290, "Est No. : 123 Est Date : 01-12-2026"]),
      row([40, "Part No"], [103, "Description of Goods"], [280, "Qty. Unit List Price Discount Price Amount"]),
      row([20, "1."], [40, "A/B-1"], [103, "SWITCH"], [280, "2.00 SET"], [360, "100.00 38.00"], [420, "%"], [480, String(net)], [530, "124.00"]),
      row([250, qty + " Units"], [440, "Bill Total"], [530, String(total)]),
    ]);
    expect(estimate(62, 2, 124)?.lines[0]).toMatchObject({ part_number: "A/B-1", mrp: 100, discount_pct: 38, rate: 62 });
    expect(estimate(70, 2, 124)).toBeNull();
    expect(estimate(62, 3, 124)).toBeNull();
    expect(estimate(62, 2, 134)).toBeNull();
  });
});

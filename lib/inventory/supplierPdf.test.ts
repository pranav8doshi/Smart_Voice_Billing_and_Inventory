import { describe, expect, it } from "vitest";
import { resolvePurchaseLines } from "@/lib/matching/purchase";
import { parseSupplierPages, parseSupplierRows } from "./supplierPdf";

// Use synthetic cells so CI exercises the layouts without any private invoices.
function row(...cells: [number, string][]) {
  return cells.map(([x, text]) => ({ x, text, y: 0 }));
}

describe("supplier PDF tables", () => {
  it("uses the Jain code and regular discount and checks the special discount and tax", () => {
    const bill = (special: string, total: string) => [
      "JAIN AUTO SPARES", "Invoice No. A90", "Invoice Date 10-Oct-2026 Due Date 10/11/2026",
      "Sr. Code Description HSN Qty Rate Disc. Spl. Taxable CGST SGST",
      "1 C32 TEST WIRE 160 871499 5 147.00 47.00 " + special + " 330.14 9.00 29.71 9.00 29.71",
      "Gross Amount 330.14", "Total Amount " + total,
    ].map(s => row([20, s]));
    const parsed = parseSupplierPages([bill("15.25", "390.00"), []]);
    expect(parsed).toMatchObject({ invoice_no: "A90", invoice_date: "2026-10-10", bill_total: 390 });
    expect(parsed?.lines[0]).toMatchObject({ part_number: "C32", description: "TEST WIRE 160", qty: 5, mrp: 147, discount_pct: 47, rate: 77.91 });
    expect(parseSupplierPages([bill("12.00", "390.00")])).toBeNull();
    expect(parseSupplierPages([bill("15.25", "410.00")])).toBeNull();
  });

  it("reads the Kesari rupee discount, ignores the HSN page and preserves the gross unit cost", () => {
    const header = ["SALE CHALLAN", "KESARI AUTOMOTIVES", "Challan Number : T/001", "Challan Date : 10/12/2026"];
    const bill = [...header, "Sr Description of HSN/SAC Qty. MRP Dis - Taxable GST GST Amount",
      "1 DRIVE (66T) (AB-12-C) 87141090 5 157.00 93.14 572.11 18.00 102.98 675.09",
      "5 93.14 572.11 102.98 675.09", "Total : 675.00",
    ].map(s => row([20, s]));
    const summary = [...header, "HSN Wise Statistics :", "1 87141090 572.11", "Total : 675.09"].map(s => row([20, s]));
    const parsed = parseSupplierPages([bill, summary]);
    expect(parsed).toMatchObject({ invoice_no: "T/001", invoice_date: "2026-12-10", bill_total: 675 });
    expect(parsed?.lines).toHaveLength(1);
    expect(resolvePurchaseLines(parsed!.lines, [], [])[0]).toMatchObject({
      description: "DRIVE (66T)", part_number: "AB-12-C", discount_pct: 14, rate: 135.02, qty: 5 });
    summary[2] = row([20, "Challan Number : T/002"]);
    expect(parseSupplierPages([bill, summary])).toBeNull();
    bill[6] = row([20, "6 93.14 572.11 102.98 675.09"]);
    expect(parseSupplierPages([bill])).toBeNull();
  });

  it("joins NS pages only when the invoice and continuation agree, allowing full-line rounding", () => {
    const header = [row([30, "NEW SHIV AUTOMOBILE (CTC)"]), row([270, "NS/7/26/27 02-Dec-26"]),
      row([56, "Description of Goods"], [160, "HSN/SAC"], [218, "Part No."], [270, "Quantity"], [330, "Rate per Disc. %"])];
    const first = [...header, row([40, "1"], [51, "SHOE"], [158, "87141090"], [280, "60 NOS 163.00 NOS 45.76 % 5,304.67"]),
      row([320, "continued to page number 2"])];
    const end = [...header, row([130, "Total"], [280, "60 NOS"], [450, "5,304.67"])];
    expect(parseSupplierPages([first, end])?.lines[0]).toMatchObject({ qty: 60, amount: 5304.67, rate: 88.41 });
    expect(parseSupplierPages([first])).toBeNull();
    end[1] = row([270, "NS/8/26/27 02-Dec-26"]);
    expect(parseSupplierPages([first, end])).toBeNull();
  });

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

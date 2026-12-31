import { expect,it,vi } from "vitest";
import { findStock, latestRates, net, orderQty, type Stock, type Plan } from "./shopTools";

it("prefers a barcode including leading zeros, and searches racks with models",()=>{
  const base={brand:"Hero",vehicle_models:["HF"],qty:5,mrp:100,description:"Cable"};
  const rows:Stock[]=[{...base,id:1,barcode:"0011",rack_location:"E-2",part_number:null},{...base,id:2,part_number:"0011",barcode:null,rack_location:null}];
  expect(findStock(rows,"0011")).toEqual([rows[1]]);
  vi.stubEnv("NEXT_PUBLIC_STOCK_SCANNING","true");
  try{expect(findStock(rows,"0011")).toEqual([rows[0]]);}
  finally{vi.unstubAllEnvs();}
  expect(findStock(rows,"hf E-2")).toEqual([rows[0]]);
});
it("plans whole units using minimums and the last 30 days",()=>{
  const r={min:2,qty:1,sold:11} as Plan;
  expect(orderQty(r,7)).toBe(2);
  expect(orderQty({...r,sold:0},30)).toBe(1);
  expect(orderQty({...r,qty:13},30)).toBe(0);
});
it("compares latest known purchase rates per supplier",()=>{
  const line={supplier:"Ruby",day:"2026-12-01",rate:5,invoice:"A",qty:1};
  expect(latestRates([line,{...line,day:"2026-12-25",supplier:" Ruby ",rate:12},
    {...line,supplier:"Other",rate:10},{...line,supplier:"Missing",rate:null}]).map(r=>r.rate)).toEqual([10,12]);
});
it("reconciles collections and supplier payments to paise",()=>{
  expect(net({method:"Cash",sales:150,bills:1,receipts:80.55,collections:20.1,payouts:10.2})).toBe(90.45);
});

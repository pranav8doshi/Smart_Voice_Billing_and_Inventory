import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { canonicalBrand, cleanRow, parseCatalogCsv, splitCsvLine, splitModels } from "./clean";

describe("splitCsvLine", () => {
  it("handles a space before a quoted cell containing commas", () => {
    const cells = splitCsvLine(' 51, Honda , 33703kte910s , "Shine, dream yuga" , Taillight glass , 138');
    expect(cells[3]).toBe("Shine, dream yuga");
    expect(cells).toHaveLength(6);
  });
});

describe("canonicalBrand", () => {
  it("merges spelling variants", () => {
    expect(canonicalBrand("HONDA       ")).toBe("Honda");
    expect(canonicalBrand("hero")).toBe("Hero");
    expect(canonicalBrand("Tvs Tyre")).toBe("TVS");
    expect(canonicalBrand("Jaslightning")).toBe("Jaslighting");
    expect(canonicalBrand("SPD OE")).toBe("SPD OE");
    expect(canonicalBrand("Gulf Multi")).toBe("Gulf Multi");
  });
});

describe("splitModels", () => {
  it("splits multi-model cells and treats brand/all as universal", () => {
    expect(splitModels("PULSAR/DIS")).toEqual(["PULSAR", "DIS"]);
    expect(splitModels("hero")).toEqual(["ALL"]);
    expect(splitModels("")).toEqual(["ALL"]);
  });
});

describe("cleanRow", () => {
  it("maps prices: c_price → customer_price, final_price → cost, m_price 0 → null", () => {
    const item = cleanRow({
      id: " 30", company_name: "LUMAX ", part_number: "216HLADT", car_model: "HF",
      description: "HEAD LIGHT ASSM", mrp: "527", discount: "35", final_price: "342.55",
      c_price: "500", m_price: "0",
    })!;
    expect(item.brand).toBe("Lumax");
    expect(item.description).toBe("Head Light Assembly");
    expect(item.category).toBe("lighting");
    expect(item.customer_price).toBe(500);
    expect(item.cost_price).toBe(342.55);
    expect(item.mechanic_price).toBeNull();
    expect(item.qty).toBe(0);
    expect(item.min_qty).toBe(2);
  });
});

describe("sample-items.csv (fake prices; the real items.csv stays private)", () => {
  it("parses every row with unique ids and a price", () => {
    const text = fs.readFileSync(path.join(__dirname, "../../sample-items.csv"), "utf8");
    const rows = parseCatalogCsv(text).map(cleanRow).filter(Boolean);
    expect(rows.length).toBe(31);
    const ids = new Set(rows.map((r) => r!.id));
    expect(ids.size).toBe(rows.length);
    const r48 = rows.find((r) => r!.id === 48)!;
    expect(r48.vehicle_models).toEqual(["ACTIVA 110HET", "3G"]);
    expect(rows.every((r) => r!.customer_price >= 0)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { dateTime, formatDate, isoDate, rupeesInWords } from "./format";

describe("shop dates", () => {
  it("uses padded day-first dates and stores ISO calendar dates", () => {
    expect(formatDate("2026-09-08")).toBe("08/09/2026");
    expect(isoDate("10/12/2026")).toBe("2026-12-10");
    expect(isoDate("29/02/2024")).toBe("2024-02-29");
    expect(formatDate(null)).toBe("");
    expect(formatDate("2026-02-30")).toBe("");
    for (const invalid of ["29/02/2026", "31/04/2026", "20/20/2026", "12/01/20", ""]) expect(isoDate(invalid)).toBe("");
  });

  it("rolls timestamps over at midnight in India", () => {
    expect(formatDate(new Date("2026-12-31T18:29:59Z"))).toBe("31/12/2026");
    expect(dateTime("2026-12-31T18:30:00Z")).toMatch(/^01\/01\/2027, /);
  });
});

describe("rupeesInWords", () => {
  it("uses the Indian system (lakh/crore) and paise", () => {
    expect(rupeesInWords(5367)).toBe("Rupees Five Thousand Three Hundred Sixty Seven Only");
    expect(rupeesInWords(105)).toBe("Rupees One Hundred Five Only");
    expect(rupeesInWords(1250000)).toBe("Rupees Twelve Lakh Fifty Thousand Only");
    expect(rupeesInWords(41.25)).toBe("Rupees Forty One and Twenty Five Paise Only");
    expect(rupeesInWords(0)).toBe("Rupees Zero Only");
  });
});

it("shows the distinguishing code and price on voice alternatives", async () => {
  const { voiceOptionLabel } = await import("./format");
  const text = voiceOptionLabel({ brand: "Honda", description: "Handle Rubber", vehicle_models: ["Unicorn"],
    part_number: "53133", mrp: 20 });
  expect(text).toContain("Unicorn");
  expect(text).toContain("53133");
  expect(text).toContain("20");
});

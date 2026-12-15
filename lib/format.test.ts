import { describe, expect, it } from "vitest";
import { rupeesInWords } from "./format";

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

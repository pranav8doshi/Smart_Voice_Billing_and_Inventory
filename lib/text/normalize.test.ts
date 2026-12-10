import { describe, expect, it } from "vitest";
import { normalizeText, parseQuantityWord, phraseKey } from "./normalize";

describe("normalizeText", () => {
  it("lowercases, collapses spaces and expands abbreviations", () => {
    expect(normalizeText("  HEAD LIGHT   ASSM ")).toBe("head light assembly");
    expect(normalizeText("REAR BREAK CABLE")).toBe("rear brake cable");
    expect(normalizeText("ACC CABLE")).toBe("accelerator cable");
  });
  it("maps vernacular words and drops filler", () => {
    expect(normalizeText("gaadi ki batti")).toBe("ki light");
    expect(normalizeText("पेट्रोल पाइप")).toBe("petrol pipe");
  });
  it("keeps size tokens and converts Devanagari digits", () => {
    expect(normalizeText("Tyre 2.75-18")).toBe("tyre 2.75-18");
    expect(normalizeText("६३०१")).toBe("6301");
  });
});

describe("phraseKey", () => {
  it("is order-insensitive so 'petrol pipe hero' == 'hero petrol pipe'", () => {
    expect(phraseKey("petrol pipe Hero")).toBe(phraseKey("Hero PETROL pipe"));
  });
});

describe("parseQuantityWord", () => {
  it("parses digits and Hindi/Marathi number words", () => {
    expect(parseQuantityWord("3")).toBe(3);
    expect(parseQuantityWord("do")).toBe(2);
    expect(parseQuantityWord("दोन")).toBe(2);
    expect(parseQuantityWord("teen")).toBe(3);
    expect(parseQuantityWord("bearing")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import type { Mention } from "@/lib/ai/types";
import { resolveMentions, type AliasRow, type CatalogInfo } from "./resolve";

const catalog = new Map<number, CatalogInfo>(
  [
    { id: 18, brand: "Hero", description: "Front And Rear Wheel Bearing", vehicle_models: ["ALL"], mrp: 105, qty: 10 },
    { id: 22, brand: "Hero", description: "Petrol Pipe", vehicle_models: ["ALL"], mrp: 17, qty: 5 },
    { id: 26, brand: "KSPL", description: "Petrol Pipe", vehicle_models: ["ALL"], mrp: 20, qty: 5 },
    { id: 30, brand: "Lumax", description: "Head Light Assembly", vehicle_models: ["HF"], mrp: 500, qty: 0 },
  ].map((c) => [c.id, c]),
);

const m = (p: Partial<Mention>): Mention => ({
  heard_text: "x", english_name: "x", brand: "", vehicle_model: "", qty: 1, status: "requested",
  item_id: 0, confidence: "high", alternatives: [], ...p,
});

describe("resolveMentions", () => {
  it("keeps valid ids, drops invented ones", () => {
    const r = resolveMentions([m({ item_id: 18 }), m({ item_id: 9999, heard_text: "mystery part" })], catalog, []);
    expect(r.find((l) => l.item_id === 18)?.group).toBe("sure");
    const bad = r.find((l) => l.heard_text === "mystery part")!;
    expect(bad.item_id).toBeNull();
    expect(bad.group).toBe("unmatched");
  });

  it("puts declined and price-only mentions in 'maybe', unticked", () => {
    const r = resolveMentions([m({ item_id: 22, status: "declined" })], catalog, []);
    expect(r[0]).toMatchObject({ group: "maybe", checked: false });
  });

  it("flags out-of-stock items and leaves them unticked", () => {
    const r = resolveMentions([m({ item_id: 30 })], catalog, []);
    expect(r[0]).toMatchObject({ group: "out_of_stock", checked: false });
  });

  it("medium confidence is pre-ticked amber, low is unticked", () => {
    const r = resolveMentions(
      [m({ item_id: 22, confidence: "medium" }), m({ item_id: 26, confidence: "low" })], catalog, []);
    expect(r.find((l) => l.item_id === 22)).toMatchObject({ group: "check", checked: true });
    expect(r.find((l) => l.item_id === 26)).toMatchObject({ group: "check", checked: false });
  });

  it("applies a confirmed alias over the AI's choice and keeps the AI pick as an alternative", () => {
    const aliases: AliasRow[] = [
      { phrase_key: "hero petrol pipe", item_id: 22, confirmations: 3, approved_by_owner: false, rejected: false },
    ];
    const r = resolveMentions(
      [m({ heard_text: "petrol pipe Hero", item_id: 26, confidence: "medium" })], catalog, aliases);
    expect(r[0]).toMatchObject({ item_id: 22, source: "alias", confidence: "high", group: "sure" });
    expect(r[0].alternatives).toContain(26);
  });

  it("ignores aliases below the confirmation threshold", () => {
    const aliases: AliasRow[] = [
      { phrase_key: "hero petrol pipe", item_id: 22, confirmations: 1, approved_by_owner: false, rejected: false },
    ];
    const r = resolveMentions([m({ heard_text: "petrol pipe hero", item_id: 26 })], catalog, aliases);
    expect(r[0].item_id).toBe(26);
  });

  it("promotes the AI's first alternative when it gave no pick (unticked, for one-tap confirm)", () => {
    const r = resolveMentions([m({ heard_text: "rear brake cable", item_id: 0, confidence: "low", alternatives: [22] })], catalog, []);
    expect(r[0]).toMatchObject({ item_id: 22, group: "check", checked: false, confidence: "low" });
  });

  it("never marks 'sure' when same brand+part exists on other rows, and offers them", () => {
    const withTwin = new Map(catalog);
    withTwin.set(31, { id: 31, brand: "Hero", description: "Petrol Pipe", vehicle_models: ["SPL"], mrp: 25, qty: 3 });
    const r = resolveMentions([m({ item_id: 22, confidence: "high" })], withTwin, []);
    expect(r[0]).toMatchObject({ item_id: 22, confidence: "medium", group: "check", checked: true });
    expect(r[0].alternatives).toContain(31);
  });

  it("uses the ordered quantity after a price inquiry", () => {
    const r = resolveMentions(
      [m({ item_id: 18, status: "price_only" }), m({ item_id: 18, qty: 2 })], catalog, []);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ qty: 2, group: "sure" });
  });
});

describe("cross-checking voice matches", () => {
  const parts = new Map(catalog);
  parts.set(64, { ...catalog.get(22)!, id: 64, brand: "Honda", description: "Wind Screen", vehicle_models: ["Shine BS6"] });
  parts.set(65, { ...parts.get(64)!, id: 65, vehicle_models: ["CB Shine"] });
  parts.set(66, { ...parts.get(64)!, id: 66, description: "Visor Screen" });
  const request = m({ heard_text: "Honda Shine BS6 windscreen", brand: "Honda", vehicle_model: "Shine BS6",
    english_name: "wind screen", item_id: 65 });

  it("corrects a conflicting variant and requires confirmation", () => {
    const [line] = resolveMentions([request], parts, []);
    expect(line).toMatchObject({ item_id: 64, checked: false, group: "check" });
    expect(line.alternatives).toContain(65);
  });
  it("does not let a learned alias overrule an explicit brand", () => {
    const aliases = [{ phrase_key: "petrol pipe", item_id: 26, confirmations: 30, approved_by_owner: false, rejected: false }];
    const [line] = resolveMentions([m({ heard_text: "petrol pipe", brand: "Hero", english_name: "petrol pipe", item_id: 22 })], parts, aliases);
    expect(line.item_id).toBe(22);
  });
  it("recovers a missed match without silently billing it", () => {
    const [line] = resolveMentions([{ ...request, item_id: 0, alternatives: [66] }], parts, []);
    expect(line).toMatchObject({ item_id: 64, checked: false });
  });
  it("keeps a generic request ambiguous when the brand was not specified", () => {
    const [line] = resolveMentions([m({ heard_text: "petrol pipe", english_name: "petrol pipe", item_id: 22 })], parts, []);
    expect(line.checked).toBe(false);
    expect(line.alternatives).toContain(26);
  });
  it("flags an incompatible brand even without a matching replacement", () => {
    const [line] = resolveMentions([m({ heard_text: "Bajaj petrol pipe", brand: "Bajaj", english_name: "petrol pipe", item_id: 22 })], parts, []);
    expect(line.checked).toBe(false);
  });
  it("respects the final corrected quantity and cancellation", () => {
    const [line] = resolveMentions([m({ item_id: 18, qty: 5 }), m({ item_id: 18, qty: 2 })], parts, []);
    expect(line.qty).toBe(2);
    const [cancelled] = resolveMentions([m({ item_id: 18 }), m({ item_id: 18, status: "declined" })], parts, []);
    expect(cancelled.checked).toBe(false);
  });
});

it("prefers the spoken model over a guessed one even when both are BS6", () => {
  const variants = new Map([
    [1, { ...catalog.get(22)!, id: 1, brand: "Honda", vehicle_models: ["Shine BS6"] }],
    [2, { ...catalog.get(22)!, id: 2, brand: "Honda", vehicle_models: ["Unicorn BS6"] }],
  ]);
  const [line] = resolveMentions([m({ heard_text: "Honda Unicorn BS6 petrol pipe", english_name: "petrol pipe",
    brand: "Honda", vehicle_model: "Shine BS6", item_id: 1 })], variants, []);
  expect(line).toMatchObject({ item_id: 2, checked: false });
});

it("does not silently substitute a different part with a common word", () => {
  const [line] = resolveMentions([m({ heard_text: "hero fork pipe", english_name: "fork pipe",
    brand: "Hero", item_id: 22 })], catalog, []);
  expect(line.checked).toBe(false);
});

it("does not merge two different models that the AI gave the same id", () => {
  const variants = new Map([
    [1, { ...catalog.get(22)!, id: 1, brand: "Honda", vehicle_models: ["Shine 125"] }],
    [2, { ...catalog.get(22)!, id: 2, brand: "Honda", vehicle_models: ["Shine 100"] }],
  ]);
  const lines = resolveMentions(["Shine 125", "Shine 100"].map(vehicle_model =>
    m({ heard_text: vehicle_model + " petrol pipe", english_name: "petrol pipe", vehicle_model, item_id: 1 })), variants, []);
  expect(lines.map(line => line.item_id).sort()).toEqual([1, 2]);
});

it("does not silently pick a brand for single-word parts like oil", () => {
  const oils = new Map([1, 2].map(id => [id, { ...catalog.get(22)!, id, brand: id === 1 ? "Gulf" : "Bosch", description: "Oil" }]));
  const [line] = resolveMentions([m({ heard_text: "oil", english_name: "oil", item_id: 1 })], oils, []);
  expect(line.checked).toBe(false);
});

it("does not let a generic alias choose between different compatible models", () => {
  const twins = new Map(catalog);
  twins.set(45, { ...catalog.get(22)!, id: 45, vehicle_models: ["SPL"] });
  const alias = { phrase_key: "petrol pipe", item_id: 22, confirmations: 3, approved_by_owner: false, rejected: false };
  const [line] = resolveMentions([m({ heard_text: "petrol pipe", english_name: "petrol pipe", item_id: 22 })], twins, [alias]);
  expect(line.checked).toBe(false);
});

it("does not tick a part when only a model matches and the part is unrelated", () => {
  const [line] = resolveMentions([m({ heard_text: "Hero battery", brand: "Hero", english_name: "battery", item_id: 22 })], catalog, []);
  expect(line.checked).toBe(false);
});

it("keeps separate conflicting lines available for manual correction", () => {
  const lines = resolveMentions(["battery", "mirror"].map(name =>
    m({ heard_text: "Hero " + name, english_name: name, brand: "Hero", item_id: 22 })), catalog, []);
  expect(lines).toHaveLength(2);
});

import { describe, expect, it } from "vitest";
import type { Mention } from "@/lib/ai/types";
import { resolveMentions, type AliasRow, type CatalogInfo } from "./resolve";

const catalog = new Map<number, CatalogInfo>(
  [
    { id: 18, brand: "Hero", description: "Front And Rear Wheel Bearing", vehicle_models: ["ALL"], customer_price: 105, qty: 10 },
    { id: 22, brand: "Hero", description: "Petrol Pipe", vehicle_models: ["ALL"], customer_price: 17, qty: 5 },
    { id: 26, brand: "KSPL", description: "Petrol Pipe", vehicle_models: ["ALL"], customer_price: 20, qty: 5 },
    { id: 30, brand: "Lumax", description: "Head Light Assembly", vehicle_models: ["HF"], customer_price: 500, qty: 0 },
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
    withTwin.set(31, { id: 31, brand: "Hero", description: "Petrol Pipe", vehicle_models: ["SPL"], customer_price: 25, qty: 3 });
    const r = resolveMentions([m({ item_id: 22, confidence: "high" })], withTwin, []);
    expect(r[0]).toMatchObject({ item_id: 22, confidence: "medium", group: "check", checked: true });
    expect(r[0].alternatives).toContain(31);
  });

  it("merges a repeated item and keeps the larger qty", () => {
    const r = resolveMentions(
      [m({ item_id: 18, status: "price_only" }), m({ item_id: 18, qty: 2 })], catalog, []);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ qty: 2, group: "sure" });
  });
});

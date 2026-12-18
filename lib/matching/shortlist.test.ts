import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { cleanRow, parseCatalogCsv } from "@/lib/catalog/clean";
import { shortlistCatalog } from "./shortlist";

const catalog = parseCatalogCsv(fs.readFileSync(path.join(__dirname, "../../sample-items.csv"), "utf8"))
  .map(cleanRow)
  .filter((x) => x !== null);

describe("shortlistCatalog", () => {
  it("keeps the rows a transcript talks about and drops most of the catalog", () => {
    const t = "Front and rear wheel bearing of Hero company. Rear brake cable Hero. Handle rubber Honda Unicorn. Ani four wind screen Shine BS6";
    const ids = shortlistCatalog(t, catalog).map((c) => c.id);
    for (const id of [18, 20, 128, 129, 64]) expect(ids).toContain(id);
    expect(ids.length).toBeLessThan(catalog.length / 2);
  });
});

it.each([
  ["43450 KTP 900S", 20],
  ["Heero plezure akselerator kebal", 21],
  ["Hero Plesure accelator cable", 21],
  ["हीरो प्लेजर एक्सीलेटर केबल", 21],
  ["Hero plezure rear brek kebal", 20],
  ["17681-KTE-600", 25],
  ["Honda Shine BS6 windscreen", 64],
  ["\u0939\u094b\u0902\u0921\u093e \u0936\u093e\u0907\u0928 \u092a\u0947\u091f\u094d\u0930\u094b\u0932 \u092a\u093e\u0907\u092a", 25],
  ["Lumax HF headlight", 30],
  ["Honda front brake cable", 345],
])("ranks the correct sample SKU first for %s", (text, id) => {
  expect(shortlistCatalog(text, catalog, 1)[0]?.id).toBe(id);
});

it("separates front and rear even when the catalog lists the rear first", () => {
  const cable = { ...catalog[0], description: "Rear Brake Cable" };
  const front = { ...cable, id: 123, description: "Front Brake Cable" };
  expect(shortlistCatalog("front brake cable", [cable, front], 1)[0].id).toBe(123);
});

it("includes actual bike models and parts in the speech vocabulary", async () => {
  const { buildVocabularyHint } = await import("../ai/prompt");
  const hint = buildVocabularyHint([{ ...catalog[0], brand: "Lumax", vehicle_models: ["Unicorn"], description: "Visor Screen" }]);
  expect(hint).toMatch(/Unicorn/i);
  expect(hint).toMatch(/visor screen/i);
});

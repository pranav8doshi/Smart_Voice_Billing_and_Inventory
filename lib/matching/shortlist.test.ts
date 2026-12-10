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

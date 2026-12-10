// Lists catalog descriptions that no category rule matches (to grow CATEGORY_RULES).
import fs from "node:fs";
import { cleanRow, parseCatalogCsv } from "../../lib/catalog/clean";
const items = parseCatalogCsv(fs.readFileSync(fs.existsSync("items.csv") ? "items.csv" : "sample-items.csv", "utf8")).map(cleanRow).filter((x) => x !== null);
const m = new Map<string, number>();
for (const i of items) if (!i.category) m.set(i.description_norm, (m.get(i.description_norm) ?? 0) + 1);
console.log([...m.entries()].sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d}(${n})`).join("; "));

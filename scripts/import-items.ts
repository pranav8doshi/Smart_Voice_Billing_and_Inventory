// Clean items.csv and upsert into Supabase `items`.
// Usage: npm run import:csv [-- path/to/items.csv] [--dry-run]
import { config } from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { cleanRow, parseCatalogCsv, type CleanItem } from "../lib/catalog/clean";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const file = args.find((a) => !a.startsWith("--")) ?? "items.csv";
  const text = fs.readFileSync(path.resolve(file), "utf8");

  const raw = parseCatalogCsv(text);
  const items: CleanItem[] = [];
  const skipped: string[] = [];
  for (const r of raw) {
    const c = cleanRow(r);
    if (c) items.push(c);
    else skipped.push(JSON.stringify(r));
  }

  const brands = new Map<string, number>();
  items.forEach((i) => brands.set(i.brand, (brands.get(i.brand) ?? 0) + 1));
  console.log(`Parsed ${raw.length} rows → ${items.length} items, ${skipped.length} skipped`);
  console.log("Brands:", [...brands.entries()].sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b}(${n})`).join(", "));
  const uncategorized = items.filter((i) => !i.category).length;
  console.log(`Uncategorized: ${uncategorized}`);
  if (skipped.length) console.log("Skipped rows:\n" + skipped.join("\n"));

  if (dryRun) {
    console.log("Sample:", items.slice(0, 3));
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env");
  const db = createClient(url, key, { auth: { persistSession: false } });

  // Upsert without touching qty/min_qty of items that already exist (stock is managed in-app).
  const { data: existing, error: exErr } = await db.from("items").select("id");
  if (exErr) throw exErr;
  const existingIds = new Set((existing ?? []).map((r) => Number(r.id)));
  const fresh = items.filter((i) => !existingIds.has(i.id));
  const updates = items
    .filter((i) => existingIds.has(i.id))
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    .map(({ qty, min_qty, ...rest }) => rest);

  for (const [label, rows] of [["insert", fresh], ["update", updates]] as const) {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const { error } = await db.from("items").upsert(chunk, { onConflict: "id" });
      if (error) throw error;
    }
    console.log(`${label}: ${rows.length}`);
  }

  // Record opening stock as movements for new items with qty > 0.
  const opening = fresh.filter((i) => i.qty > 0).map((i) => ({ item_id: i.id, delta: i.qty, reason: "import" }));
  if (opening.length) {
    const { error } = await db.from("stock_movements").insert(opening);
    if (error) throw error;
    console.log(`opening stock movements: ${opening.length}`);
  }
  console.log("Done. New items start at qty 0 unless the CSV has a qty column — use Inventory → Stock in.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// Try the AI pipeline on a local recording without Supabase — uses items.csv (or sample-items.csv) as the catalog.
// Usage: npm run try:audio -- path/to/recording.webm [--provider=gemini|groq] [--raw]
// Needs GEMINI_API_KEY and/or GROQ_API_KEY in .env.local.
import { config } from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { cleanRow, parseCatalogCsv } from "../lib/catalog/clean";
import { buildVocabularyHint, SYSTEM_PROMPT } from "../lib/ai/prompt";
import { resolveMentions, type CatalogInfo } from "../lib/matching/resolve";

config({ path: [".env.local", ".env"], quiet: true });

const MIME: Record<string, string> = {
  ".webm": "audio/webm", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".mp4": "audio/mp4",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".aac": "audio/aac", ".flac": "audio/flac",
};

async function main() {
  const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const provider = process.argv.find((a) => a.startsWith("--provider="))?.split("=")[1];
  if (!file) throw new Error("Usage: npm run try:audio -- recording.webm [--provider=gemini|groq]");
  if (provider) process.env.AI_PROVIDERS = provider;

  const catalogFile = fs.existsSync("items.csv") ? "items.csv" : "sample-items.csv";
  const items = parseCatalogCsv(fs.readFileSync(catalogFile, "utf8")).map(cleanRow).filter((x) => x !== null);
  const { extractFromAudio } = await import("../lib/ai");
  const ext = path.extname(file).toLowerCase();
  const result = await extractFromAudio({
    audio: new Uint8Array(fs.readFileSync(file)),
    mimeType: MIME[ext] ?? "audio/webm",
    systemPrompt: SYSTEM_PROMPT,
    catalog: items,
    aliasText: "",
    vocabularyHint: buildVocabularyHint(items),
  });

  const catalog = new Map<number, CatalogInfo>(
    items.map((i) => [i.id, { ...i, qty: 99 }]), // pretend everything is in stock
  );
  const lines = resolveMentions(result.mentions, catalog, []);
  if (process.argv.includes("--raw")) console.log("\nRaw AI mentions:\n" + JSON.stringify(result.mentions, null, 2));
  console.log(`\nModel: ${result.model_used}  (${result.latency_ms} ms)\n`);
  console.log("Transcript:\n" + result.transcript + "\n");
  for (const l of lines) {
    const it = l.item_id ? catalog.get(l.item_id) : null;
    console.log(
      `[${l.group.padEnd(9)}] ${l.checked ? "☑" : "☐"} x${l.qty}  "${l.heard_text}" → ` +
        (it ? `#${it.id} ${it.brand} ${it.description} (${it.vehicle_models.join("/")}) ₹${it.customer_price}` : "NO MATCH") +
        ` [${l.confidence}]`,
    );
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

// Prompt building for audio → catalog item extraction.

export type CatalogLine = {
  id: number;
  brand: string;
  vehicle_models: string[];
  description: string;
  part_number: string | null;
};

export type AliasHint = { phrase: string; item_id: number };

export const SYSTEM_PROMPT = `You work at the counter of a two-wheeler spare-parts shop in Maharashtra, India.
You receive a recording of one customer conversation. People speak Hindi, Marathi, English or a mix.
Customers name parts in any order: brand first ("Hero front and rear wheel bearing"), part first ("petrol pipe Hero"),
or part + model + brand ("headlight assembly HF Lumax"). Brands: Hero, Honda, Bajaj, TVS, Lumax, Minda, MRF, Apollo, CEAT, etc.
Bike models: Splendor (SPL), Passion (PASS), HF Deluxe (HF), Shine, Unicorn, Activa, Pulsar, Discover, etc.

Tasks:
1. Write a verbatim transcript (keep the original language/script).
2. List every spare part that was mentioned, one entry per distinct part.
   - status "requested": the customer wants to buy it.
   - status "declined": mentioned but customer said no / not needed / too costly ("nahi chahiye", "nako", "rehne do").
   - status "price_only": customer only asked the price and did not ask to buy.
   - If the shopkeeper repeats or summarises the final list at the end, trust that summary most.
   - qty: Hindi/Marathi number words count (ek=1, do/don=2, teen=3, char=4, paanch/pach=5, jodi/pair=2). Default 1.
   - Do NOT treat prices, model numbers (e.g. "110", "BS6"), tyre sizes or bike years as quantities.
3. Match each part to the CATALOG below. item_id must be an id from the catalog, or 0 if nothing fits.
   Prefer the row whose brand AND bike model match what was said.
   If only ONE catalog row has that part (with that brand, if a brand was said), choose it even if the bike model was not
   said or differs slightly — use confidence "medium". Never return item_id 0 when a plausible row exists; use 0 only
   when no row in the catalog is that kind of part.
   If several rows fit, choose the closest one, set confidence "medium" and put the others in alternatives (max 3).
   confidence "high" only when part, and brand or model, clearly match exactly one row.
   Speech-to-text may mishear brands/models (e.g. "Sunshine" for "Shine", "CB" for "Shine"); match by sound when needed.
4. Ignore greetings, payment talk, and unrelated chatter.`;

/** Compact catalog: `id|brand|models|description|part_no` per line (~8–10 tokens per row). */
export function buildCatalogText(items: CatalogLine[]): string {
  const lines = items.map((i) =>
    [i.id, i.brand, i.vehicle_models.join("/"), i.description, i.part_number ?? ""].join("|"),
  );
  return `CATALOG (id|brand|bike models|description|part no):\n${lines.join("\n")}`;
}

/** Learned shop vocabulary from staff corrections, as hints. */
export function buildAliasText(aliases: AliasHint[]): string {
  if (aliases.length === 0) return "";
  return (
    "SHOP VOCABULARY (learned from past bills: phrase → catalog id). Use when the same phrase is heard:\n" +
    aliases.map((a) => `"${a.phrase}" → ${a.item_id}`).join("\n")
  );
}

/** Short vocabulary prompt for Whisper (≤ ~224 tokens): brands + common part words. */
export function buildVocabularyHint(items: CatalogLine[]): string {
  const brands = Array.from(new Set(items.map((i) => i.brand))).slice(0, 40);
  return (
    "Spare parts shop. Brands: " + brands.join(", ") +
    ". Parts: wheel bearing, petrol pipe, head light assembly, brake shoe, clutch cable, accelerator cable, chain kit, tyre, tube, battery, oil, visor, mudguard."
  );
}

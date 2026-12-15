// Cheap local shortlist: keep only catalog rows whose words appear (fuzzily) in the transcript.
// Used when the full catalog would not fit a provider's token budget (e.g. Groq free tier, 8K TPM).
import type { CatalogLine } from "@/lib/ai/prompt";
import { normalizeText } from "@/lib/text/normalize";

const STOP = new Set([
  "and", "the", "of", "for", "with", "ka", "ki", "ke", "hai", "che", "chi", "cha", "ani", "aur", "de", "do", "dena",
  "pahije", "chahiye", "ek", "bhai", "company", "front", "rear", "all", "set", "type",
]);

function tokens(s: string): string[] {
  return normalizeText(s).split(/[\s/,-]+/).filter((t) => t.length >= 2 && !STOP.has(t));
}

/** Two words "match" if equal, or one is a ≥4-char prefix of the other (bearing/bearings, cable/cables). */
function wordMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.length >= 4 && l.startsWith(s);
}

export function shortlistCatalog(transcript: string, catalog: CatalogLine[], max = 120): CatalogLine[] {
  const heard = Array.from(new Set(tokens(transcript)));
  if (heard.length === 0) return catalog.slice(0, max);
  const scored = catalog.map((c) => {
    const descWords = tokens(c.description);
    const metaWords = tokens(`${c.brand} ${c.vehicle_models.join(" ")} ${c.part_number ?? ""}`);
    let score = 0;
    for (const w of descWords) if (heard.some((h) => wordMatch(h, w))) score += 2; // part words matter most
    const descHit = score > 0;
    if (!descHit) return { c, score, descHit };
    for (const w of metaWords) if (heard.some((h) => wordMatch(h, w))) score += 1;
    return { c, score, descHit };
  });
  return scored
    .filter((s) => s.descHit)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((s) => s.c);
}

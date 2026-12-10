// Text normalization shared by catalog import, search, alias memory and the AI pipeline.

/** Shop abbreviations / common misspellings → canonical words. Keys are lowercase whole words. */
export const ABBREVIATIONS: Record<string, string> = {
  assm: "assembly",
  assy: "assembly",
  asmbly: "assembly",
  acc: "accelerator",
  ign: "ignition",
  break: "brake",
  ruber: "rubber",
  linner: "liner",
  paidel: "pedal",
  paddle: "pedal",
  tell: "tail",
  alluminium: "aluminium",
  rr: "rectifier regulator",
  tt: "tube type",
  tl: "tubeless",
  cdi: "cdi",
};

/** Hindi/Marathi words (romanised + Devanagari) a customer may use → English part words. */
export const VERNACULAR_SYNONYMS: Record<string, string> = {
  batti: "light",
  "बत्ती": "light",
  gaadi: "",
  gadi: "",
  "गाडी": "",
  "पेट्रोल": "petrol",
  "पाइप": "pipe",
  "पाईप": "pipe",
  "टायर": "tyre",
  tayar: "tyre",
  tire: "tyre",
  "ब्रेक": "brake",
  "चेन": "chain",
  "बेअरिंग": "bearing",
  "बेयरिंग": "bearing",
  "हेडलाइट": "headlight",
  "क्लच": "clutch",
  "केबल": "cable",
  "तेल": "oil",
  tel: "oil",
  "शीशा": "mirror",
  sheesha: "mirror",
  shisha: "mirror",
  "आरसा": "mirror",
  aarsa: "mirror",
};

/** Number words (Hindi + Marathi, romanised + Devanagari) → number. */
export const NUMBER_WORDS: Record<string, number> = {
  ek: 1, "एक": 1,
  do: 2, don: 2, "दो": 2, "दोन": 2,
  teen: 3, tin: 3, "तीन": 3,
  char: 4, chaar: 4, "चार": 4,
  panch: 5, paanch: 5, pach: 5, "पांच": 5, "पाँच": 5, "पाच": 5,
  che: 6, chhe: 6, saha: 6, "छह": 6, "सहा": 6,
  saat: 7, sat: 7, "सात": 7,
  aath: 8, "आठ": 8,
  nau: 9, "नौ": 9, "नऊ": 9,
  das: 10, daha: 10, "दस": 10, "दहा": 10,
  jodi: 2, "जोड़ी": 2, "जोडी": 2, pair: 2,
};

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

export function devanagariDigitsToAscii(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

/**
 * Normalize free text for matching: lowercase, ascii digits, strip punctuation
 * (keeps / . - inside tokens like 2.75-18), collapse whitespace, expand abbreviations.
 */
export function normalizeText(input: string | null | undefined): string {
  if (!input) return "";
  let s = devanagariDigitsToAscii(input.normalize("NFC")).toLowerCase();
  s = s.replace(/[,;:!?"'()[\]{}|]+/g, " ").replace(/\s+/g, " ").trim();
  const words = s.split(" ").map((w) => {
    if (w in ABBREVIATIONS) return ABBREVIATIONS[w];
    if (w in VERNACULAR_SYNONYMS) return VERNACULAR_SYNONYMS[w];
    return w;
  });
  return words.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

/** Normalized key used for alias memory (order-insensitive, de-duplicated tokens). */
export function phraseKey(input: string | null | undefined): string {
  const tokens = normalizeText(input).split(" ").filter(Boolean);
  return Array.from(new Set(tokens)).sort().join(" ");
}

/** Parse a spoken quantity token ("do", "3", "दोन") → number, or null. */
export function parseQuantityWord(token: string): number | null {
  const t = devanagariDigitsToAscii(token.trim().toLowerCase());
  if (/^\d+$/.test(t)) return Number(t);
  return NUMBER_WORDS[t] ?? null;
}

/** Title-case helper for display. */
export function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

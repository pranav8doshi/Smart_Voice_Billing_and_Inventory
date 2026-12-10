// Cleans raw catalog rows (items.csv) into the shape of the `items` table.
import { DEFAULT_MIN_QTY } from "@/lib/config";
import { normalizeText, titleCase } from "@/lib/text/normalize";

export type RawItemRow = {
  id: string;
  company_name: string;
  part_number: string;
  car_model: string;
  description: string;
  mrp: string;
  discount: string;
  final_price: string;
  c_price: string;
  m_price: string;
  qty?: string;
  min_qty?: string;
};

export type CleanItem = {
  id: number;
  brand: string;
  brand_norm: string;
  part_number: string | null;
  vehicle_models: string[];
  description: string;
  description_norm: string;
  category: string | null;
  keywords: string;
  mrp: number | null;
  discount_pct: number | null;
  cost_price: number | null;
  customer_price: number;
  mechanic_price: number | null;
  qty: number;
  min_qty: number;
  active: boolean;
};

/** Known brand spellings → canonical display name (keys are lowercase, spaces collapsed). */
const BRAND_CANON: Record<string, string> = {
  honda: "Honda",
  hero: "Hero",
  bajaj: "Bajaj",
  tvs: "TVS",
  "tvs tyre": "TVS",
  "tvs tyres": "TVS",
  mrf: "MRF",
  ceat: "CEAT",
  jk: "JK",
  exide: "Exide",
  minda: "Minda",
  bosh: "Bosch",
  ngk: "NGK",
  lumax: "Lumax",
  rolon: "Rolon",
  apollo: "Apollo",
  sunshine: "Sunshine",
  castrol: "Castrol",
  bosch: "Bosch",
  kspl: "KSPL",
  sspec: "SSPEC",
  moksha: "Moksha",
  jaslighting: "Jaslighting",
  jaslightning: "Jaslighting",
};

/** Model cells that mean "fits any bike". */
const UNIVERSAL_MODELS = new Set(["all", "hero", "honda", "bajaj", "tvs", "car", ""]);

/** Category inference: first matching rule wins (checked against normalized description). */
const CATEGORY_RULES: [RegExp, string][] = [
  [/\b(tyre|tube type|tubeless|ngp|zapper|rib)\b/, "tyre"],
  [/\btube\b/, "tube"],
  [/\boil\b/, "oil"],
  [/\bbattery\b/, "battery"],
  [/\bbearing\b/, "bearing"],
  [/\bchain\b/, "chain"],
  [/\bcable\b/, "cable"],
  [/\b(light|led|lamp|indicator|bulb|headlight|taillight)\b/, "lighting"],
  [/\b(brake|shoe|drum|disc|pad)\b/, "brake"],
  [/\bfilter\b/, "filter"],
  [/\b(clutch|plate)\b/, "clutch"],
  [/\b(rim|spoke|wheel)\b/, "wheel"],
  [/\b(shock absorber|shocker|fork|suspension)\b/, "suspension"],
  [/\block\b/, "locks"],
  [/\b(piston|block|cooling fan|grease)\b/, "engine"],
  [/\b(visor|mudguard|wind screen|cowl|panel|mirror|glass)\b/, "body"],
  [/\b(ignition|cdi|coil|relay|rectifier|wiring|switch|horn|plug|starter|meter)\b/, "electrical"],
  [/\b(handle|grip|footrest|stand|guard|dicki|hook|axle|boot|bush)\b/, "frame"],
  [/\b(petrol|fuel|pipe)\b/, "fuel"],
  [/\b(kick|gear|pedal|lever)\b/, "controls"],
  [/\b(fork|shocker|suspension)\b/, "suspension"],
];

/** Vernacular search keywords added per category so Hindi/Marathi transcripts still match. */
const CATEGORY_KEYWORDS: Record<string, string> = {
  tyre: "tayar टायर",
  tube: "tyub ट्यूब",
  oil: "tel तेल ऑइल",
  battery: "betri बैटरी बॅटरी",
  bearing: "bearing बेयरिंग बेअरिंग",
  chain: "chain चेन",
  cable: "cable केबल",
  lighting: "batti बत्ती लाइट",
  brake: "brake ब्रेक",
  filter: "filter फिल्टर",
  clutch: "clutch क्लच",
  wheel: "wheel पहिया चाक",
  body: "body",
  electrical: "wiring वायरिंग",
  fuel: "petrol पेट्रोल पाइप",
  controls: "",
  suspension: "shocker शॉकर",
  engine: "engine इंजन",
  locks: "lock taala ताला चाबी",
  frame: "",
};

function num(s: string | undefined): number | null {
  if (s == null) return null;
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function canonicalBrand(raw: string): string {
  const key = raw.trim().replace(/\s+/g, " ").toLowerCase();
  if (!key) return "Unknown";
  if (BRAND_CANON[key]) return BRAND_CANON[key];
  const trimmed = raw.trim().replace(/\s+/g, " ");
  // Short all-caps names are acronyms (SF, SPD OE); keep them, otherwise title-case.
  if (trimmed === trimmed.toUpperCase() && trimmed.replace(/\s/g, "").length <= 5) return trimmed;
  return titleCase(trimmed);
}

export function splitModels(raw: string): string[] {
  const parts = raw
    .split(/[/,]/)
    .map((p) => p.trim().replace(/\s+/g, " ").toUpperCase())
    .filter(Boolean);
  if (parts.length === 0) return ["ALL"];
  const out = parts.map((p) => (UNIVERSAL_MODELS.has(p.toLowerCase()) ? "ALL" : p));
  return Array.from(new Set(out));
}

export function inferCategory(descriptionNorm: string): string | null {
  for (const [re, cat] of CATEGORY_RULES) if (re.test(descriptionNorm)) return cat;
  return null;
}

/** Display description: collapse spaces, fix known misspellings, keep shop wording otherwise. */
export function cleanDescription(raw: string): string {
  return titleCase(
    raw
      .trim()
      .replace(/\s+/g, " ")
      .replace(/\bbreak\b/gi, "brake")
      .replace(/\bruber\b/gi, "rubber")
      .replace(/\blinner\b/gi, "liner")
      .replace(/\bpaidel\b/gi, "pedal")
      .replace(/\btell light\b/gi, "tail light")
      .replace(/\bassm\b/gi, "assembly"),
  );
}

export function cleanRow(r: RawItemRow): CleanItem | null {
  const id = num(r.id);
  if (id == null) return null;
  const description = cleanDescription(r.description ?? "");
  if (!description) return null;
  const brand = canonicalBrand(r.company_name ?? "");
  const description_norm = normalizeText(description);
  const category = inferCategory(description_norm);
  const vehicle_models = splitModels(r.car_model ?? "");
  const mrp = num(r.mrp);
  const c = num(r.c_price);
  const m = num(r.m_price);
  const customer_price = c && c > 0 ? c : (mrp ?? 0);
  const part_number = (r.part_number ?? "").trim().replace(/\s+/g, " ") || null;
  const keywords = [category ? CATEGORY_KEYWORDS[category] : "", brand.toLowerCase()]
    .filter(Boolean)
    .join(" ");
  return {
    id,
    brand,
    brand_norm: brand.toLowerCase(),
    part_number,
    vehicle_models,
    description,
    description_norm,
    category,
    keywords,
    mrp,
    discount_pct: num(r.discount),
    cost_price: num(r.final_price),
    customer_price,
    mechanic_price: m && m > 0 ? m : null,
    qty: Math.max(0, Math.trunc(num(r.qty) ?? 0)),
    min_qty: Math.max(0, Math.trunc(num(r.min_qty) ?? DEFAULT_MIN_QTY)),
    active: true,
  };
}

/**
 * Tolerant CSV parser for the shop export: trims cells, allows spaces before quotes
 * (e.g. ` "Shine, dream yuga"`), and maps headers by name.
 */
export function parseCatalogCsv(text: string): RawItemRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row: Record<string, string> = {};
    header.forEach((h, i) => (row[h] = (cells[i] ?? "").trim()));
    return row as RawItemRow;
  });
}

export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === "") {
      inQuotes = true;
      cur = "";
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

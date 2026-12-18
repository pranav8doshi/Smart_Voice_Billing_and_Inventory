import type { CatalogLine } from "@/lib/ai/prompt";
import { normalizeText } from "@/lib/text/normalize";
import { voiceWordMatcher } from "./voiceWords";

// Keep the voice dictionary separate from stored item names and learned alias keys.
const terms: Record<string, string> = {
  "होंडा": "honda", "होन्डा": "honda",
  "हीरो": "hero", "बजाज": "bajaj",
  "शाइन": "shine", "शाईन": "shine",
  "यूनिकॉर्न": "unicorn",
  "एक्टिवा": "activa", "पल्सर": "pulsar",
  "स्प्लेंडर": "splendor",
  "प्लेजर": "pleasure", "प्लेज़र": "pleasure",
  "एक्सीलेटर": "accelerator", "एक्सिलरेटर": "accelerator", "एक्सेलरेटर": "accelerator",
  "शू": "shoe", "लेफ्ट": "left", "राइट": "right",
  "फ्रंट": "front", "रियर": "rear",
  "हैंडल": "handle", "रबर": "rubber",
  "व्हील": "wheel", "हेंडल": "handle",
  "फिल्टर": "filter", "बैटरी": "battery",
  spl: "splendor", splendour: "splendor", pass: "passion", dis: "discover",
  headlight: "head light", taillight: "tail light", windscreen: "wind screen",
  mudguard: "mud guard", gearbox: "gear box", back: "rear", lh: "left", rh: "right",
};
const stop = new Set("and the of for with ka ki ke hai che chi cha ani aur de do dena pahije chahiye ek bhai company all set type".split(" "));
const position = new Set(["front", "rear", "left", "right"]);

function words(text: string) {
  const tokens = normalizeText(text).replace(/\bbs[\s-]*(vi|iv|[46])\b/g, (_, n) =>
    n === "vi" || n === "6" ? "bs6" : "bs4")
    .split(/[\s/.,-]+/).flatMap(t => Object.hasOwn(terms, t) ? terms[t].split(" ") : [t]);
  return [...new Set(tokens.filter(t => t.length >= 2 && !stop.has(t)))];
}

function matches(a: string, b: string) {
  return a === b || (a.length >= 4 && b.length >= 4 && !/\d/.test(a + b) && (a.startsWith(b) || b.startsWith(a)));
}

type Part = Omit<CatalogLine, "part_number"> & { part_number?: string | null };
const compact = (value: string) => normalizeText(value).replace(/[^a-z0-9]/g, "");

export function voiceIndex<T extends Part>(catalog: T[]) {
  const entries = catalog.map(item => ({
    item, brand: words(item.brand), models: words(item.vehicle_models.join(" ")),
    part: words(item.description), code: compact(item.part_number ?? ""),
  }));
  const byId = new Map(entries.map(e => [e.item.id, e]));
  const brands = new Set(entries.flatMap(e => e.brand));
  const models = new Set(entries.flatMap(e => e.models));
  const correct = voiceWordMatcher(new Set([...brands, ...models, ...entries.flatMap(e => e.part)]));

  return (heard: string, name = "", brand = "", model = "") => {
    const corrections = new Set<string>();
    function corrected(text: string) {
      return [...new Set(words(text).map(token => {
        const match = correct(token);
        if (match !== token) corrections.add(match);
        return match;
      }))];
    }
    const spoken = corrected(heard);
    const namedBrand = corrected(brand);
    const namedModel = corrected(model);
    const spokenBrands = spoken.filter(w => brands.has(w) && !models.has(w));
    const spokenModels = spoken.filter(w => models.has(w) && (!brands.has(w) || spokenBrands.length > 0)
      && (/[a-z]/.test(w) || /^\d{3}$/.test(w)));
    const brandHints = spokenBrands.length > 1 && namedBrand.some(w => spokenBrands.includes(w))
      ? namedBrand : spokenBrands.length ? spokenBrands : namedBrand;
    const modelHints = spokenModels.some(w => !/^(bs\d+|\d+)$/.test(w))
      ? spokenModels : [...new Set([...namedModel, ...spokenModels])];
    const spokenSizes = spokenModels.filter(w => /^\d{3}$/.test(w));
    const sizes = spokenSizes.length ? spokenSizes : namedModel.filter(w => /^\d{3}$/.test(w));
    const partName = corrected(name);
    const query = [...new Set([...spoken, ...partName])];
    const codes = normalizeText(heard).split(/[^a-z0-9]+/).filter(Boolean);
    const possibleCodes = new Set<string>();
    for (let i = 0; i < codes.length; i++) {
      let code = "";
      for (const piece of codes.slice(i, i + 6)) {
        code += piece;
        if (code.length >= 4 && /\d/.test(code)) possibleCodes.add(code);
      }
    }
    // A long mixed alphanumeric code is a specific SKU, never a spelling hint.
    const hasSpokenCode = codes.some(t => t.length >= 7 && /[a-z]/.test(t) && /\d{4}/.test(t) && !models.has(t));
    const has = (w: string) => query.some(t => matches(t, w));
    const ranked = [];
    for (const entry of entries) {
      const { item, part, code } = entry;
      const exactCode = possibleCodes.has(code);
      const hits = part.filter(w => !position.has(w) && has(w)).length;
      if (!exactCode && !hits) continue;
      const brandHit = brandHints.some(w => entry.brand.includes(w));
      const modelHits = modelHints.filter(w => entry.models.includes(w)).length;
      const sideHits = part.filter(w => position.has(w) && has(w)).length;
      const missing = part.filter(w => !has(w)).length;
      const spokenHits = part.filter(w => spoken.some(t => matches(t, w))).length;
      const approximate = !exactCode && [part, entry.brand, entry.models].some(tags => tags.some(t => corrections.has(t)));
      const score = (exactCode ? 100 : 0) + spokenHits * 2 + hits * 5 + sideHits * 4 + (brandHit ? 4 : 0)
        - (approximate ? 1 : 0)
        + modelHits * 3 - Math.min(3, missing);
      ranked.push({ item, score, exactCode, hits, brandHit, modelHits, sideHits, approximate });
    }
    ranked.sort((a, b) => b.score - a.score);
    function conflicts(id: number) {
      const entry = byId.get(id);
      if (!entry) return true;
      if (hasSpokenCode && !possibleCodes.has(entry.code)) return true;
      if (brandHints.length && !brandHints.some(w => entry.brand.includes(w))) return true;
      if (modelHints.length && entry.models.length) {
        const family = modelHints.filter(w => !/^(bs\d+|\d+)$/.test(w));
        if (!(family.length ? family : modelHints).some(w => entry.models.includes(w))) return true;
        if (sizes.length && entry.models.some(w => /^\d{3}$/.test(w)) && !sizes.some(w => entry.models.includes(w))) return true;
      }
      const required = partName.filter(w => !position.has(w) && !brandHints.includes(w) && !modelHints.includes(w));
      if (required.length > 0 && !possibleCodes.has(entry.code)
          && required.filter(w => entry.part.some(t => matches(t, w))).length <= required.length / 2) return true;
      for (const [a, b] of [["front", "rear"], ["left", "right"], ["bs4", "bs6"]]) {
        const tags = [...entry.part, ...entry.models];
        const hints = spoken.includes(a) || spoken.includes(b) ? spoken : [...partName, ...namedModel];
        if (hints.includes(a) !== hints.includes(b) && tags.includes(a) !== tags.includes(b)
            && hints.includes(a) !== tags.includes(a)) return true;
      }
      return false;
    }
    return { ranked, conflicts };
  };
}

export function shortlistCatalog(transcript: string, catalog: CatalogLine[], max = 120): CatalogLine[] {
  return voiceIndex(catalog)(transcript).ranked.slice(0, max).map(r => r.item);
}

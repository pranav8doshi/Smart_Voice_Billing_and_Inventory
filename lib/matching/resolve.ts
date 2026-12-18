// Turns raw AI mentions into review lines: validates ids, applies alias memory, groups for the review screen.
import { ALIAS_MIN_CONFIRMATIONS } from "@/lib/config";
import type { Mention } from "@/lib/ai/types";
import { voiceIndex } from "./shortlist";
import { phraseKey } from "@/lib/text/normalize";

export type CatalogInfo = {
  id: number;
  brand: string;
  description: string;
  vehicle_models: string[];
  part_number?: string | null;
  mrp: number;
  qty: number;
};

export type AliasRow = {
  phrase_key: string;
  item_id: number;
  confirmations: number;
  approved_by_owner: boolean;
  rejected: boolean;
};

export type ReviewGroup = "sure" | "check" | "maybe" | "out_of_stock" | "unmatched";

export type ReviewLine = {
  key: string;
  heard_text: string;
  heard_key: string;
  english_name: string;
  qty: number;
  status: Mention["status"];
  item_id: number | null;
  confidence: Mention["confidence"];
  alternatives: number[];
  source: "alias" | "ai" | "catalog";
  group: ReviewGroup;
  checked: boolean;
};

/** Pick the strongest usable alias for a phrase key. */
export function findAlias(key: string, aliases: AliasRow[]): AliasRow | null {
  if (!key) return null;
  const usable = aliases.filter(
    (a) => a.phrase_key === key && !a.rejected && (a.approved_by_owner || a.confirmations >= ALIAS_MIN_CONFIRMATIONS),
  );
  if (usable.length === 0) return null;
  usable.sort((a, b) => Number(b.approved_by_owner) - Number(a.approved_by_owner) || b.confirmations - a.confirmations);
  // Conflicting aliases with equal strength → don't auto-apply.
  if (usable.length > 1 && usable[0].approved_by_owner === usable[1].approved_by_owner
      && usable[0].confirmations === usable[1].confirmations) return null;
  return usable[0];
}

export function resolveMentions(
  mentions: Mention[],
  catalog: Map<number, CatalogInfo>,
  aliases: AliasRow[],
): ReviewLine[] {
  const lines: ReviewLine[] = [];

  const siblingIndex = buildSiblingIndex(catalog);
  const lookup = voiceIndex([...catalog.values()]);

  mentions.forEach((m, idx) => {
    const heard_key = phraseKey(m.heard_text);
    let item_id: number | null = m.item_id > 0 && catalog.has(m.item_id) ? m.item_id : null;
    let confidence = item_id ? m.confidence : "low";
    let source: ReviewLine["source"] = "ai";
    let alternatives = m.alternatives.filter((a) => catalog.has(a) && a !== item_id);

    const { ranked, conflicts } = lookup(m.heard_text, m.english_name, m.brand, m.vehicle_model);
    const alias =
      findAlias(heard_key, aliases) ??
      findAlias(phraseKey(`${m.brand} ${m.english_name} ${m.vehicle_model}`), aliases);
    if (alias && catalog.has(alias.item_id) && !conflicts(alias.item_id)) {
      if (item_id && item_id !== alias.item_id) alternatives = [item_id, ...alternatives];
      item_id = alias.item_id;
      confidence = "high";
      source = "alias";
      alternatives = alternatives.filter((a) => a !== item_id);
    }

    const compatible = ranked.filter(r => !conflicts(r.item.id));
    const best = compatible[0];
    const strong = best && (best.exactCode || best.hits >= 2 || best.brandHit || best.modelHits > 0 || best.sideHits > 0 || best.approximate);
    const tied = best && compatible[1]?.score === best.score;
    // Never auto-charge a local correction. Keep the model's original suggestion available.
    const explicit = !!(m.brand.trim() || m.vehicle_model.trim() || best?.exactCode || best?.sideHits
      || (best?.approximate && best.modelHits && item_id && conflicts(item_id)));
    if (strong && best.item.id !== item_id
        && (!item_id || (!tied && explicit && (best.exactCode || source !== "alias")))) {
      if (item_id) alternatives.unshift(item_id);
      item_id = best.item.id;
      confidence = "low";
      source = "catalog";
    }
    if (!item_id && alternatives.length) {
      item_id = alternatives[0];
      confidence = "low";
    }
    if (item_id) {
      const siblings = siblingIndex.get(siblingKey(catalog.get(item_id)!)) ?? [];
      if (siblings.length > 1 && confidence === "high") confidence = "medium";
      const uncertain = tied || (strong && best.item.id !== item_id);
      const approximate = compatible.find(r => r.item.id === item_id)?.approximate;
      if (approximate || conflicts(item_id) || uncertain || m.qty === 0) confidence = "low";
      const suggestions = compatible.slice(0, 5).filter(r => r.score >= best.score - 5).map(r => r.item.id);
      alternatives = [...new Set([...suggestions, ...alternatives, ...siblings])].filter(id => id !== item_id);
    }

    const qty = Math.max(1, m.qty || 1);
    lines.push({
      key: `m${idx}`,
      heard_text: m.heard_text,
      heard_key,
      english_name: m.english_name,
      qty,
      status: m.status,
      item_id,
      confidence,
      alternatives: alternatives.slice(0, 5),
      source,
      ...groupFor(m.status, item_id, confidence, qty, catalog),
    });
  });

  return dedupe(lines);
}

function siblingKey(c: CatalogInfo): string {
  return `${c.brand.toLowerCase()}|${c.description.toLowerCase().replace(/\s+/g, " ").trim()}`;
}

function buildSiblingIndex(catalog: Map<number, CatalogInfo>): Map<string, number[]> {
  const idx = new Map<string, number[]>();
  for (const c of catalog.values()) {
    const k = siblingKey(c);
    idx.set(k, [...(idx.get(k) ?? []), c.id]);
  }
  return idx;
}

function groupFor(
  status: Mention["status"],
  item_id: number | null,
  confidence: Mention["confidence"],
  qty: number,
  catalog: Map<number, CatalogInfo>,
): { group: ReviewGroup; checked: boolean } {
  if (status !== "requested") return { group: "maybe", checked: false };
  if (!item_id) return { group: "unmatched", checked: false };
  const stock = catalog.get(item_id)!.qty;
  if (stock <= 0 || stock < qty) return { group: "out_of_stock", checked: false };
  if (confidence === "high") return { group: "sure", checked: true };
  return { group: "check", checked: confidence === "medium" };
}

/** Keep the latest explicit request or cancellation, ignoring subsequent price inquiries. */
function dedupe(lines: ReviewLine[]): ReviewLine[] {
  const order: Record<ReviewGroup, number> = { sure: 0, check: 1, out_of_stock: 2, unmatched: 3, maybe: 4 };
  const byItem = new Map<number, ReviewLine>();
  const out: ReviewLine[] = [];
  for (const l of lines) {
    if (l.item_id == null) {
      out.push(l);
      continue;
    }
    const prev = byItem.get(l.item_id);
    if (!prev) {
      byItem.set(l.item_id, l);
      out.push(l);
      continue;
    }
    if (l.status === "requested" && prev.status === "requested"
        && (l.confidence === "low" || prev.confidence === "low")
        && phraseKey(l.english_name) !== phraseKey(prev.english_name)) {
      // Different parts can be assigned the same wrong ID. Let staff repair both.
      out.push(l);
    } else if (l.status !== "price_only" || prev.status === "price_only") {
      Object.assign(prev, { ...l, key: prev.key });
    }
  }
  return out.sort((a, b) => order[a.group] - order[b.group]);
}

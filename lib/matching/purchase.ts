// Resolve AI-read supplier bill lines to catalog items: part number first, then this supplier's learned codes,
// then the AI's (validated) pick. Pure — unit-tested.
import { phraseKey } from "@/lib/text/normalize";

export type PurchaseCatalogItem = {
  id: number; brand: string; description: string; vehicle_models: string[]; part_number: string | null;
  cost_price?: number | null;
};
export type SupplierCode = { code_key: string; item_id: number; confirmations: number };

export type ScannedLine = {
  line_text: string; part_number: string; description: string; brand: string;
  qty: number; rate: number; amount: number; item_id: number; confidence: "high" | "medium" | "low"; alternatives: number[];
};

export type PurchaseLine = {
  key: string;
  item_id: number | null;
  qty: number;
  rate: number | null;
  checked: boolean;
  confidence: "high" | "medium" | "low";
  match: "part_number" | "supplier_code" | "ai" | "none" | "manual";
  alternatives: number[];
  supplier_code: string;  // as printed (part no or description)
  code_key: string;       // normalized key for supplier code memory
  line_text: string;
};

/** "43450-KTP-900S" / "43450ktp900s " → "43450ktp900s" */
export function normPartNo(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Key used to remember what a supplier calls an item. Prefer the part number when printed. */
export function codeKeyFor(line: { part_number: string; description: string; brand: string }): string {
  const pn = normPartNo(line.part_number);
  return pn.length >= 4 ? `pn:${pn}` : `tx:${phraseKey(`${line.brand} ${line.description}`)}`;
}

export function resolvePurchaseLines(
  scanned: ScannedLine[],
  catalog: PurchaseCatalogItem[],
  codes: SupplierCode[],
): PurchaseLine[] {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  // Part number → item, only when the part number is unique in the catalog (sizes like 3.00-18 repeat).
  const pnCount = new Map<string, number[]>();
  for (const c of catalog) {
    const pn = normPartNo(c.part_number);
    if (pn.length >= 4) pnCount.set(pn, [...(pnCount.get(pn) ?? []), c.id]);
  }

  return scanned.map((s, i) => {
    const code_key = codeKeyFor(s);
    let item_id: number | null = s.item_id > 0 && byId.has(s.item_id) ? s.item_id : null;
    let confidence = item_id ? s.confidence : "low";
    let match: PurchaseLine["match"] = item_id ? "ai" : "none";
    let alternatives = s.alternatives.filter((a) => byId.has(a) && a !== item_id);

    const known = codes
      .filter((c) => c.code_key === code_key && byId.has(c.item_id))
      .sort((a, b) => b.confirmations - a.confirmations)[0];
    const pnHits = pnCount.get(normPartNo(s.part_number)) ?? [];

    let pick: number | null = null;
    let how: PurchaseLine["match"] | null = null;
    if (pnHits.length === 1) {
      pick = pnHits[0];
      how = "part_number";
    } else if (known) {
      pick = known.item_id;
      how = "supplier_code";
    }
    if (pick != null && how) {
      if (item_id && item_id !== pick) alternatives = [item_id, ...alternatives];
      item_id = pick;
      confidence = "high";
      match = how;
      alternatives = alternatives.filter((a) => a !== pick);
    } else if (!item_id && alternatives.length) {
      item_id = alternatives[0]; // AI hesitated but suggested something → offer it, unticked
      alternatives = alternatives.slice(1);
      confidence = "low";
      match = "ai";
    }

    const qty = Math.max(1, Math.round(s.qty || 1));
    const rate = s.rate > 0 ? s.rate : s.amount > 0 && qty > 0 ? Math.round((s.amount / qty) * 100) / 100 : null;
    return {
      key: `l${i}`,
      item_id,
      qty,
      rate,
      checked: item_id != null && confidence !== "low",
      confidence,
      match,
      alternatives: alternatives.slice(0, 5),
      supplier_code: s.part_number || s.description,
      code_key,
      line_text: s.line_text,
    };
  });
}

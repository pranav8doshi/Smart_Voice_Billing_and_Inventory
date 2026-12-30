// Match printed numbers first, followed by learned codes, exact names and reviewed AI suggestions.
import { phraseKey, normalizeText } from "@/lib/text/normalize";
import { buyingPrice } from "@/lib/payments";

export type PurchaseCatalogItem = {
  id: number; brand: string; description: string; vehicle_models: string[]; part_number: string | null;
  cost_price?: number | null;
};
export type SupplierCode = { code_key: string; item_id: number; confirmations: number };

export type ScannedLine = {
  line_text: string; part_number: string; description: string; brand: string;
  review_reason?: string;
  rate_from_amount?: boolean;
  mrp?: number | null; discount_pct?: number | null;
  qty: number; rate: number; amount: number; item_id: number; confidence: "high" | "medium" | "low"; alternatives: number[];
};

export type PurchaseLine = {
  history_id?: number;
  key: string;
  part_number: string;
  description: string;
  brand: string;
  mrp: number | null;
  discount_pct: number | null;
  item_id: number | null;
  qty: number;
  rate: number | null;
  checked: boolean;
  confidence: "high" | "medium" | "low";
  match: "part_number" | "description" | "supplier_code" | "ai" | "none" | "manual" | "ambiguous";
  alternatives: number[];
  supplier_code: string;  // as printed (part no or description)
  code_key: string;       // normalized key for supplier code memory
  line_text: string;
  review_reason?: string;
};

/** "43450-KTP-900S" / "43450ktp900s " → "43450ktp900s" */
export function normPartNo(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Key used to remember what a supplier calls an item. Prefer the part number when printed. */
export function codeKeyFor(line: { part_number: string; description: string; brand: string }): string {
  const pn = normPartNo(line.part_number);
  return pn ? `pn:${pn}` : `tx:${phraseKey(`${line.brand} ${line.description}`)}`;
}

export function resolvePurchaseLines(
  scanned: ScannedLine[],
  catalog: PurchaseCatalogItem[],
  codes: SupplierCode[],
): PurchaseLine[] {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  // Part number → item, only when the part number is unique in the catalog (sizes like 3.00-18 repeat).
  const pnCount = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  const name = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  for (const c of catalog) {
    const pn = normPartNo(c.part_number);
    if (pn) pnCount.set(pn, [...(pnCount.get(pn) ?? []), c.id]);
    const key = name(c.description);
    if (key) byName.set(key, [...(byName.get(key) ?? []), c.id]);
  }

  return scanned.map((s, i) => {
    const code_key = codeKeyFor(s);
    let item_id: number | null = s.item_id > 0 && byId.has(s.item_id) ? s.item_id : null;
    let confidence = item_id ? s.confidence : "low";
    let match: PurchaseLine["match"] = item_id ? "ai" : "none";
    let alternatives = s.alternatives.filter((a) => byId.has(a) && a !== item_id);

    const known = codes
      .filter((c) => c.code_key === code_key && byId.has(c.item_id))
      .sort((a, b) => b.confirmations - a.confirmations);
    const pnHits = pnCount.get(normPartNo(s.part_number)) ?? [];
    const names = (byName.get(name(s.description)) ?? []).filter(id => !s.part_number || !byId.get(id)?.part_number);

    let pick: number | null = null;
    let how: PurchaseLine["match"] | null = null;
    if (pnHits.length === 1) {
      pick = pnHits[0];
      how = "part_number";
    } else if (known.length === 1) {
      pick = known[0].item_id;
      how = "supplier_code";
    } else if (!pnHits.length && !known.length && names.length === 1) {
      pick = names[0];
      how = "description";
    } else if (!item_id && (pnHits.length || known.length || names.length)) {
      match = "ambiguous";
      alternatives = [...new Set([...pnHits, ...known.map(c => c.item_id), ...names])];
    }
    if (pick != null && how) {
      if (item_id && item_id !== pick) alternatives = [item_id, ...alternatives];
      item_id = pick;
      confidence = "high";
      match = how;
      alternatives = alternatives.filter((a) => a !== pick);
    } else if (match !== "ambiguous" && !item_id && alternatives.length) {
      item_id = alternatives[0]; // AI hesitated but suggested something → offer it, unticked
      alternatives = alternatives.slice(1);
      confidence = "low";
      match = "ai";
    }

    const qty = Math.max(1, Math.round(s.qty || 1));
    const mrp = s.mrp ?? null;
    const discount_pct = s.discount_pct ?? null;
    const cost = !s.rate_from_amount && mrp != null && discount_pct != null ? buyingPrice(String(mrp), String(discount_pct)) : "";
    const rate = cost ? Number(cost) : s.rate > 0 ? s.rate : s.amount > 0 && qty > 0 ? Math.round((s.amount / qty) * 100) / 100 : null;
    const candidate = item_id ? byId.get(item_id) : null;
    const conflict = candidate?.part_number && s.part_number && normPartNo(candidate.part_number) !== normPartNo(s.part_number);
    const review_reason = [s.review_reason?.trim(), qty !== s.qty && "Check the quantity on the original bill.",
      conflict && "Printed and catalog part numbers differ. Check the part before adding stock.",
      match === "ai" && "Confirm the suggested match or create a separate part.",
      pnHits.length > 1 && "Several items share this part number.",
      candidate && s.brand && name(candidate.brand) !== name(s.brand) && "Check the company against the catalog.",
    ].filter(Boolean).join(" ");
    return {
      key: `l${i}`,
      part_number: s.part_number, description: s.description, brand: s.brand, mrp, discount_pct,
      item_id,
      qty,
      rate,
      // New parts remain drafts until the owner confirms the purchase.
      checked: !review_reason && (item_id != null ? confidence !== "low" : match === "none" && !!s.description.trim() && mrp !== null),
      review_reason,
      confidence,
      match,
      alternatives: alternatives.slice(0, 5),
      supplier_code: s.part_number || s.description,
      code_key,
      line_text: s.line_text,
    };
  });
}

/** Keep repeated prices separate, but show the combined stock change for the same part. */
export function stockKey(line: PurchaseLine) {
  if (line.item_id !== null) return `id:${line.item_id}`;
  const part = normPartNo(line.part_number);
  return part ? `pn:${part}` : `name:${line.description.trim().toLowerCase()}`;
}

export function purchaseSummary(lines: PurchaseLine[]) {
  const quantities = new Map<string, number>();
  let units = 0, paise = 0;
  for (const line of lines) {
    if (!line.checked) continue;
    const key = stockKey(line);
    quantities.set(key, (quantities.get(key) ?? 0) + line.qty);
    units += line.qty;
    paise += Math.round((line.rate ?? 0) * 100) * line.qty;
  }
  return { quantities, units, total: paise / 100 };
}

/** Rebuild supplier codes from the owner's corrections. Manual lines never rename an item. */
export function purchaseRow(line: PurchaseLine, source: "ai_correct" | "ai_edited" | "manual", revision = false) {
  const manual = line.match === "manual";
  return {
    item_id: line.item_id, qty: line.qty, rate: line.rate, source,
    supplier_code: manual ? "" : line.part_number.trim() || line.description.trim(),
    code_key: manual || !(line.part_number.trim() || line.description.trim()) ? "" : codeKeyFor(line),
    ...(!manual && {
      // The purchase RPC also writes this description into the stock catalog on import.
      ...((revision || line.item_id === null) && { description: line.description.trim(), description_norm: normalizeText(line.description) }),
      part_number: line.part_number.trim(),
      brand: line.brand, mrp: line.mrp, discount_pct: line.discount_pct,
    }),
  };
}

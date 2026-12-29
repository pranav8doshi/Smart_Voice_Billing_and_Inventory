import { normPartNo, type ScannedLine } from "@/lib/matching/purchase";
import { buyingPrice } from "@/lib/payments";

/** Normalize the printed columns after photo transcription, before catalog matching. */
export function normalizeEstimateLine<T extends ScannedLine>(
  line: T, layout: "item_code" | "rack" | "other", supplier = "",
): T {
  // Ruby's second Part No is blank. Its rack column does not make it a rack estimate.
  const ruby = /\bruby\s+sales\s+corp/i.test(supplier);
  const printed = line.line_text.match(/^[\s|]*(?:\d{1,3}[.)|\s]+)?(\d{5}\s*-\s*[a-z0-9]{3,4}\s*-\s*[a-z0-9]{3,5}(?:\s*-\s*S)?)(?=$|[\s|])/i)?.[1];
  const field = line.part_number.trim();
  const plausible = /^\d{5}[a-z0-9]{6,10}$/.test(normPartNo(field));
  if (ruby || (layout === "rack" && (printed || plausible)) || (layout === "other" && printed && !field)) {
    const part_number = printed ?? (plausible ? field : "");
    const conflict = printed && field && normPartNo(field) !== normPartNo(printed);
    if (!part_number || conflict) {
      const warning = "Check the left Part No column on the original bill.";
      return { ...line, part_number, review_reason: [line.review_reason, warning].filter(Boolean).join(" ") };
    }
    return { ...line, part_number };
  }
  if (layout === "other") return line;
  let description = line.description.trim().replace(/\s+/g, " ");
  let part_number = line.part_number.replace(/\s+/g, "");
  if (layout === "rack") {
    // The rack identifies a storage location. The first bracketed code belongs to the part.
    const code = description.match(/^\(([^()]+)\)\s*(.+)$/);
    part_number = code?.[1].trim() ?? "";
    if (code) description = code[2];
  }
  let review_reason = line.review_reason;
  if (!review_reason && line.mrp != null && line.discount_pct != null && line.amount > 0) {
    const cost = buyingPrice(String(line.mrp), String(line.discount_pct));
    if (!cost || Math.abs(Number(cost) * line.qty - line.amount) > 0.005 * line.qty + 0.01) {
      review_reason = "Quantity and discounted price do not match the printed amount.";
    }
  }
  return { ...line, description, part_number, review_reason };
}

import "server-only";
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "@/lib/config";
import { normalizeEstimateLine } from "@/lib/inventory/estimate";
import { buildCatalogText, type CatalogLine } from "./prompt";

/** One line of a supplier bill as read by the AI. item_id 0 = no catalog match. */
export const BillLineSchema = z.object({
  line_text: z.string(),
  review_reason: z.string().optional(),
  part_number: z.string(),
  description: z.string(),
  brand: z.string(),
  qty: z.number().min(0).max(100000),
  mrp: z.number().nonnegative().nullable(),
  discount_pct: z.number().min(0).max(100).nullable(),
  rate: z.number().min(0),
  amount: z.number().min(0),
  item_id: z.number().int().min(0),
  confidence: z.enum(["high", "medium", "low"]),
  alternatives: z.array(z.number().int()).max(5),
});
export type BillLine = z.infer<typeof BillLineSchema>;

export const BillScanSchema = z.object({
  summary_only: z.boolean().default(false),
  estimate_layout: z.enum(["item_code", "rack", "other"]).default("other"),
  supplier_name: z.string(),
  invoice_no: z.string(),
  invoice_date: z.string(), // YYYY-MM-DD or ""
  bill_total: z.number().min(0),
  lines: z.array(BillLineSchema),
});
export type BillScan = z.infer<typeof BillScanSchema>;

const SCHEMA = {
  type: "object",
  properties: {
    summary_only: { type: "boolean", description: "True only for a legible final page with totals and no item rows. False if unclear." },
    estimate_layout: { type: "string", enum: ["item_code", "rack", "other"] },
    supplier_name: { type: "string", description: "Seller / distributor name printed on the bill. Empty if unknown." },
    invoice_no: { type: "string", description: "Bill / invoice number. Empty if none." },
    invoice_date: { type: "string", description: "Bill date as YYYY-MM-DD. Empty if unreadable." },
    bill_total: { type: "number", description: "Grand total printed on the bill (0 if unreadable)." },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          line_text: { type: "string", description: "The whole line as written." },
          review_reason: { type: "string", description: "Short reason to check a crossed-out, changed or unclear item. Empty for clear rows." },
          part_number: { type: "string", description: "Part number / code if printed, else empty." },
          description: { type: "string", description: "Item description as written." },
          brand: { type: "string", description: "Brand if written, else empty." },
          qty: { type: "number" },
          mrp: { type: ["number", "null"], description: "Printed list price per unit before discount. Null if absent." },
          discount_pct: { type: ["number", "null"], description: "Printed discount percent, e.g. 38 or 15.25. Null if absent." },
          rate: { type: "number", description: "Buying price per unit after discount if available, else 0." },
          amount: { type: "number", description: "Line amount, else 0." },
          item_id: { type: "integer", description: "Best matching catalog id, or 0 if none fits." },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          alternatives: { type: "array", items: { type: "integer" } },
        },
        required: ["line_text", "review_reason", "part_number", "description", "brand", "qty", "mrp", "discount_pct", "rate", "amount", "item_id", "confidence", "alternatives"],
      },
    },
  },
  required: ["summary_only", "estimate_layout", "supplier_name", "invoice_no", "invoice_date", "bill_total", "lines"],
} as const;

const PROMPT = `You read purchase bills (supplier invoices) for a two-wheeler spare parts shop in Maharashtra, India.
Bills may be printed, PDF, or HANDWRITTEN (kachcha bill), in English, Hindi or Marathi, possibly several pages/photos of one bill.

Extract:
- supplier_name, invoice_no, invoice_date (YYYY-MM-DD), bill_total (grand total).
- Read numeric dates day first (08-09-2026 means 8 September 2026). Use the invoice or challan date. Ignore due dates.
- Bill To, Party and Consignee identify the buyer. Leave missing or covered seller, date and invoice number empty. Never guess.
- Use the printed Total after rounding. Ignore previous balances, Balance, payments and handwritten sums. Use 0 if the total is cut off.
- For a crossed-out row, overwritten quantity, conflicting handwriting or unclear value, keep the readable printed row and set review_reason describing what needs checking. Include both readings in line_text. For clear rows return an empty review_reason.
- Every ITEM line (skip tax/GST/discount/round-off/total rows). qty must be the quantity, not a price or a size like 2.75-18.
- Keep repeated rows separate. description = full Description of Goods, including wrapped text and brand.
- part_number = exact P/N, B/N or Part No, preserving spaces, slashes and hyphens. Leave blank if empty. Never use HSN/SAC or serial number.
- RUBY SALES CORPORATION / Honda invoices: estimate_layout is "other" even when a Rack column exists. There may be TWO Part No columns. Read the populated LEFT Part No between Sl. No. and Description of Goods. Ignore the empty Part No after GST and the rack location. Include the serial and full code at the start of line_text. Preserve trailing suffixes such as "- S". Check 0 vs O against the image. Flag unclear codes in review_reason without guessing.
- qty = Billed Quantity, Quantity or Qty. Ignore units (PCS, NOS, PIC, SET). discount_pct = Disc / Discount %, including printed zero. Never use GST %.
- SHIV AUTO AGENCY: Price is mrp. Ignore Taxable Rate. NEW SHIV AUTOMOBILE (NS/...): Rate is mrp.
- Shiva Sales ESTIMATE: use Est No and Est Date. List Price is mrp, Price is rate, Bill Total excludes old balance. Party Details is the buyer.
- Set estimate_layout to "other" except for these two estimate tables:
  * "item_code" for Item name, Item Code, Quantity, Price/Unit, Discount, Amount. Use Invoice Details. Join wrapped Item Code fragments. Leave blank codes empty. Keep parenthesized model names in the description. Price/Unit is mrp. Read the line Discount percent.
  * "rack" for Rack No., Description of Goods, HSN/SAC, Quantity, Rate, Disc., Amount. Ignore rack locations. Copy the entire description including all leading parenthesized codes and wrapped model names. Rate is mrp and Disc. is a percentage.
- JAIN AUTO SPARES: Code is part_number, Rate is mrp. Use Disc. % for discount_pct. Spl. Disc. removes GST before tax is added back.
- KESARI AUTOMOTIVES sale challan: use Challan Number and Date. Extract the final parenthesized part number. Discount is a rupee amount, leave discount_pct null and use Amount divided by Qty for rate. Skip HSN Wise Statistics and repeated headings.
- rate = unit buying price after discount. amount = printed line amount. Leave mrp and discount_pct null when not shown.

Match each line to the CATALOG below (id|brand|bike models|description|part no):
- If a part number is printed and it matches a catalog part no, use that row (confidence "high").
- Otherwise match by brand + description + bike model. If several rows fit, pick the closest (confidence "medium")
  and list others in alternatives (max 3). Use item_id 0 only if no catalog row is that kind of part.
- Handwritten text may be misspelled or abbreviated (brg = bearing, cbl = cable, assy/assm = assembly).`;

export class UnreadablePage extends Error {}

/** Scan photos independently so a valid first page cannot hide missing pages. */
export async function scanSupplierBill(files: { data: Uint8Array; mime: string }[], catalog: CatalogLine[], hints: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY not set");
  const ai = new GoogleGenAI({ apiKey });
  const started = Date.now();

  const parts = files.map((f) =>
    f.mime === "application/pdf"
      ? { type: "document" as const, data: Buffer.from(f.data).toString("base64"), mime_type: "application/pdf" }
      : { type: "image" as const, data: Buffer.from(f.data).toString("base64"), mime_type: f.mime },
  );

  const context = [buildCatalogText(catalog), hints].filter(Boolean).join("\n\n");
  if (new Set(parts.map(part => part.data)).size !== parts.length) {
    throw new UnreadablePage("The same photo was selected twice. Remove the repeated photo and retry.");
  }
  const pages = await Promise.all(parts.map(async (part, index) => {
    const task = part.type === "document" ? "Read all pages of this supplier PDF." :
      `Read photo ${index + 1} of ${parts.length}. Extract every item on this page even if the header is missing or numbering continues. Ignore brought-forward and carried-forward totals. Leave absent header fields empty.`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const interaction = await ai.interactions.create({
          model: GEMINI_MODEL,
          system_instruction: PROMPT,
          input: [
            { type: "text", text: context }, part,
            { type: "text", text: task + " Return JSON." },
          ],
          generation_config: { temperature: 0.1, thinking_level: "low" },
          response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
          store: false,
        });
        if (!interaction.output_text) throw new Error("AI returned no output");
        const page = BillScanSchema.parse(JSON.parse(interaction.output_text));
        if (page.lines.length || (index > 0 && index === parts.length - 1 && page.summary_only && page.bill_total > 0)) {
          return page;
        }
      } catch {
        console.error(`[purchases/scan] page ${index + 1}, attempt ${attempt} failed`);
      }
    }
    throw new UnreadablePage(`Could not read items on page ${index + 1} of ${parts.length}. Check that page and retry, or enter the bill manually.`);
  }));

  const header = (key: "supplier_name" | "invoice_no" | "invoice_date") =>
    pages.find(p => p[key].trim())?.[key].trim() ?? "";
  const supplier_name = header("supplier_name");
  for (const key of ["supplier_name", "invoice_no", "invoice_date"] as const) {
    const values = pages.map(p => p[key].toLowerCase().replace(/\s+/g, "")).filter(Boolean);
    if (new Set(values).size > 1) {
      throw new UnreadablePage(`The photos show different ${key.replace("_", " ")} values. Check the pages and retry.`);
    }
  }
  const seen = new Map<string,number>();
  const lines = pages.flatMap((p, i) => p.lines.map(raw => {
    const layout = p.estimate_layout === "other" && !p.supplier_name.trim() ? pages[0].estimate_layout : p.estimate_layout;
    const line = normalizeEstimateLine(raw, layout, supplier_name);
    const key = JSON.stringify([(line.part_number || line.description).toLowerCase().replace(/\s+/g, ""),
      line.qty, line.amount, line.mrp, line.rate]);
    const earlier = seen.get(key);
    if (earlier !== undefined && earlier !== i) {
      line.review_reason = [line.review_reason, `Page ${i+1} may repeat a row from page ${earlier+1}.`].filter(Boolean).join(" ");
    } else seen.set(key, i);
    return line;
  }));
  return {
    supplier_name, invoice_no: header("invoice_no"), invoice_date: header("invoice_date"),
    bill_total: pages[pages.length - 1].bill_total, lines, page_counts: pages.map(p => p.lines.length),
    model_used: `gemini:${GEMINI_MODEL}`, latency_ms: Date.now() - started,
  };
}

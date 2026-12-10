import "server-only";
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "@/lib/config";
import { buildCatalogText, type CatalogLine } from "./prompt";

/** One line of a supplier bill as read by the AI. item_id 0 = no catalog match. */
export const BillLineSchema = z.object({
  line_text: z.string(),
  part_number: z.string(),
  description: z.string(),
  brand: z.string(),
  qty: z.number().min(0).max(100000),
  rate: z.number().min(0),
  amount: z.number().min(0),
  item_id: z.number().int().min(0),
  confidence: z.enum(["high", "medium", "low"]),
  alternatives: z.array(z.number().int()).max(5),
});
export type BillLine = z.infer<typeof BillLineSchema>;

export const BillScanSchema = z.object({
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
          part_number: { type: "string", description: "Part number / code if printed, else empty." },
          description: { type: "string", description: "Item description as written." },
          brand: { type: "string", description: "Brand if written, else empty." },
          qty: { type: "number" },
          rate: { type: "number", description: "Rate per unit before tax if available, else 0." },
          amount: { type: "number", description: "Line amount, else 0." },
          item_id: { type: "integer", description: "Best matching catalog id, or 0 if none fits." },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          alternatives: { type: "array", items: { type: "integer" } },
        },
        required: ["line_text", "part_number", "description", "brand", "qty", "rate", "amount", "item_id", "confidence", "alternatives"],
      },
    },
  },
  required: ["supplier_name", "invoice_no", "invoice_date", "bill_total", "lines"],
} as const;

const PROMPT = `You read purchase bills (supplier invoices) for a two-wheeler spare parts shop in Maharashtra, India.
Bills may be printed, PDF, or HANDWRITTEN (kachcha bill), in English, Hindi or Marathi, possibly several pages/photos of one bill.

Extract:
- supplier_name, invoice_no, invoice_date (YYYY-MM-DD), bill_total (grand total).
- Every ITEM line (skip tax/GST/discount/round-off/total rows). qty must be the quantity, not a price or a size like 2.75-18.
- rate = price per unit (before GST if shown); amount = line amount.

Match each line to the CATALOG below (id|brand|bike models|description|part no):
- If a part number is printed and it matches a catalog part no, use that row (confidence "high").
- Otherwise match by brand + description + bike model. If several rows fit, pick the closest (confidence "medium")
  and list others in alternatives (max 3). Use item_id 0 only if no catalog row is that kind of part.
- Handwritten text may be misspelled or abbreviated (brg = bearing, cbl = cable, assy/assm = assembly).`;

/** Read one supplier bill (1–6 photos or a PDF) with Gemini and propose catalog matches. */
export async function scanSupplierBill(files: { data: Uint8Array; mime: string }[], catalog: CatalogLine[], hints: string)
  : Promise<BillScan & { model_used: string; latency_ms: number }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY not set");
  const ai = new GoogleGenAI({ apiKey });
  const started = Date.now();

  const parts = files.map((f) =>
    f.mime === "application/pdf"
      ? { type: "document" as const, data: Buffer.from(f.data).toString("base64"), mime_type: "application/pdf" }
      : { type: "image" as const, data: Buffer.from(f.data).toString("base64"), mime_type: f.mime },
  );

  const interaction = await ai.interactions.create({
    model: GEMINI_MODEL,
    system_instruction: PROMPT,
    input: [
      { type: "text", text: [buildCatalogText(catalog), hints].filter(Boolean).join("\n\n") },
      ...parts,
      { type: "text", text: `Read this supplier bill (${files.length} file(s), same bill) and return JSON.` },
    ],
    generation_config: { temperature: 0.1, thinking_level: "low" },
    response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
    store: false,
  });
  const text = interaction.output_text;
  if (!text) throw new Error("AI returned no output");
  const parsed = BillScanSchema.parse(JSON.parse(text));
  return { ...parsed, model_used: `gemini:${GEMINI_MODEL}`, latency_ms: Date.now() - started };
}

import { z } from "zod";
import type { CatalogLine } from "./prompt";

/** One thing the customer talked about, as returned by the LLM. item_id 0 = no catalog match. */
export const MentionSchema = z.object({
  heard_text: z.string(),
  english_name: z.string(),
  brand: z.string(),
  vehicle_model: z.string(),
  qty: z.number().int().min(0).max(999),
  status: z.enum(["requested", "declined", "price_only"]),
  item_id: z.number().int().min(0),
  confidence: z.enum(["high", "medium", "low"]),
  alternatives: z.array(z.number().int()).max(5),
});
export type Mention = z.infer<typeof MentionSchema>;

export const ExtractionSchema = z.object({
  transcript: z.string(),
  mentions: z.array(MentionSchema),
});
export type Extraction = z.infer<typeof ExtractionSchema>;

/** JSON Schema sent to providers (kept in sync with ExtractionSchema by hand; all fields required for strict mode). */
export const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    transcript: { type: "string", description: "Verbatim transcript in the original language/script." },
    mentions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          heard_text: { type: "string", description: "Exact words used for this part, as spoken." },
          english_name: { type: "string", description: "Part name in English, e.g. 'front wheel bearing'." },
          brand: { type: "string", description: "Brand if said, else empty string." },
          vehicle_model: { type: "string", description: "Bike model if said, else empty string." },
          qty: { type: "integer", description: "Quantity requested; 1 if not said." },
          status: { type: "string", enum: ["requested", "declined", "price_only"] },
          item_id: { type: "integer", description: "Best matching catalog id, or 0 if none fits." },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          alternatives: {
            type: "array",
            items: { type: "integer" },
            description: "Up to 3 other plausible catalog ids.",
          },
        },
        required: [
          "heard_text", "english_name", "brand", "vehicle_model", "qty",
          "status", "item_id", "confidence", "alternatives",
        ],
      },
    },
  },
  required: ["transcript", "mentions"],
} as const;

/** What the AI pipeline hands back to the API route. */
export type ExtractionResult = Extraction & { model_used: string; latency_ms: number };

/** Inputs every provider receives. Providers build the catalog prompt themselves (full or shortlisted). */
export type ExtractionInput = {
  audio: Uint8Array;
  mimeType: string;
  systemPrompt: string;
  catalog: CatalogLine[];
  aliasText: string; // learned shop vocabulary hints ("" if none)
  vocabularyHint: string;
};

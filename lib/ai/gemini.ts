import "server-only";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "@/lib/config";
import { buildCatalogText } from "./prompt";
import { EXTRACTION_JSON_SCHEMA, ExtractionSchema, type Extraction, type ExtractionInput } from "./types";

/** One multimodal call: audio + catalog → transcript + matched mentions (JSON). */
export async function geminiExtract(input: ExtractionInput): Promise<Extraction> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY not set");
  const ai = new GoogleGenAI({ apiKey });

  const interaction = await ai.interactions.create({
    model: GEMINI_MODEL,
    system_instruction: input.systemPrompt,
    // Catalog first so the long, identical prefix benefits from implicit caching.
    input: [
      { type: "text", text: [buildCatalogText(input.catalog), input.aliasText].filter(Boolean).join("\n\n") },
      { type: "audio", data: Buffer.from(input.audio).toString("base64"), mime_type: baseMime(input.mimeType) },
      { type: "text", text: "Transcribe this conversation and extract the parts as JSON." },
    ],
    generation_config: { temperature: 0.1, thinking_level: "low" },
    response_format: { type: "text", mime_type: "application/json", schema: EXTRACTION_JSON_SCHEMA },
    store: false,
  });

  const text = interaction.output_text;
  if (!text) throw new Error("Gemini returned no output");
  return ExtractionSchema.parse(JSON.parse(text));
}

/** "audio/webm;codecs=opus" → "audio/webm" */
function baseMime(m: string): string {
  return m.split(";")[0].trim() || "audio/webm";
}

import "server-only";
import Groq, { toFile } from "groq-sdk";
import { GROQ_LLM_MODEL, GROQ_STT_MODEL } from "@/lib/config";
import { shortlistCatalog } from "@/lib/matching/shortlist";
import { buildCatalogText } from "./prompt";
import { EXTRACTION_JSON_SCHEMA, ExtractionSchema, type Extraction, type ExtractionInput } from "./types";

// Groq free tier allows ~8K tokens/minute per model, so only send rows the transcript mentions.
const GROQ_MAX_CATALOG_ROWS = 120;

function client(): Groq {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY not set");
  return new Groq({ apiKey });
}

/** Fallback path: Whisper transcript → LLM strict-JSON extraction. */
export async function groqExtract(input: ExtractionInput): Promise<Extraction> {
  const groq = client();
  const ext = input.mimeType.includes("mp4") ? "m4a" : input.mimeType.includes("ogg") ? "ogg" : "webm";
  const stt = await groq.audio.transcriptions.create({
    file: await toFile(Buffer.from(input.audio), `recording.${ext}`, { type: input.mimeType }),
    model: GROQ_STT_MODEL,
    prompt: input.vocabularyHint,
    // Leave unset for mixed-language conversations.
    language: process.env.GROQ_STT_LANGUAGE?.trim() || undefined,
    temperature: 0,
  });
  const transcript = (stt.text ?? "").trim();
  if (!transcript) return { transcript: "", mentions: [] };

  const completion = await groq.chat.completions.create({
    model: GROQ_LLM_MODEL,
    temperature: 0.1,
    messages: [
      {
        role: "system",
        content: [
          input.systemPrompt,
          buildCatalogText(shortlistCatalog(transcript, input.catalog, GROQ_MAX_CATALOG_ROWS)),
          input.aliasText,
        ].filter(Boolean).join("\n\n"),
      },
      {
        role: "user",
        content:
          `TRANSCRIPT (speech-to-text, may contain errors):\n${transcript}\n\n` +
          `Return JSON. Put this transcript (lightly cleaned) in "transcript".`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "extraction", schema: EXTRACTION_JSON_SCHEMA as unknown as Record<string, unknown>, strict: true },
    },
  });
  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error("Groq returned no output");
  return { ...ExtractionSchema.parse(JSON.parse(text)), transcript };
}

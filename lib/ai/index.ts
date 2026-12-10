import "server-only";
import { GEMINI_MODEL, GROQ_LLM_MODEL, GROQ_STT_MODEL } from "@/lib/config";
import { geminiExtract } from "./gemini";
import { groqExtract } from "./groq";
import type { ExtractionInput, ExtractionResult } from "./types";

/**
 * Run extraction with the primary provider, falling back to the next on error
 * (rate limit, outage, bad JSON). Order is configurable via AI_PROVIDERS="gemini,groq".
 */
export async function extractFromAudio(input: ExtractionInput): Promise<ExtractionResult> {
  const order = (process.env.AI_PROVIDERS ?? "gemini,groq").split(",").map((s) => s.trim());
  const errors: string[] = [];
  for (const name of order) {
    const started = Date.now();
    try {
      if (name === "gemini" && process.env.GEMINI_API_KEY) {
        const r = await geminiExtract(input);
        return { ...r, model_used: `gemini:${GEMINI_MODEL}`, latency_ms: Date.now() - started };
      }
      if (name === "groq" && process.env.GROQ_API_KEY) {
        const r = await groqExtract(input);
        return { ...r, model_used: `groq:${GROQ_STT_MODEL}+${GROQ_LLM_MODEL}`, latency_ms: Date.now() - started };
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[ai] ${name} failed:`, msg);
      errors.push(`${name}: ${msg}`);
    }
  }
  throw new Error(errors.length ? `All AI providers failed — ${errors.join(" | ")}` : "No AI provider API key configured");
}

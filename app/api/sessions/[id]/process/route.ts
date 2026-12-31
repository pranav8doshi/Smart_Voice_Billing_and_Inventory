import { extractFromAudio } from "@/lib/ai";
import { matchesContainer, MAX_AUDIO_BYTES } from "@/lib/uploadChecks";
import { allItems } from "@/lib/inventory/pages";
import { getSession, transition } from "@/lib/server/sessions";
import { buildAliasText, buildVocabularyHint, SYSTEM_PROMPT, type CatalogLine } from "@/lib/ai/prompt";
import {
  ALIAS_MIN_CONFIRMATIONS, FULL_CATALOG_PROMPT_MAX_ITEMS, MAX_PROMPT_ALIASES, RECORDINGS_BUCKET,
} from "@/lib/config";
import { resolveMentions, type AliasRow, type CatalogInfo } from "@/lib/matching/resolve";
import { handle, HttpError, requireCaller, supabaseAdmin, takeQuota } from "@/lib/server/supabase";

export const maxDuration = 120;

/** Transcribe + extract items for a recording session, then store the AI proposal for review. */
export async function POST(req: Request, ctx: RouteContext<"/api/sessions/[id]/process">) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const { id } = await ctx.params;
    const db = supabaseAdmin();

    const session = await getSession(id, caller);
    if (!["uploaded", "failed", "review"].includes(session.status)) {
      throw new HttpError(409, `Session is ${session.status}`);
    }
    if (!session.audio_path) throw new HttpError(410, "Audio no longer available");

    try {
      await takeQuota(caller.id, "transcribe");
    } catch (e) {
      if (session.status === "uploaded") {
        await transition(id, ["uploaded"], { status: "failed",
          error: e instanceof HttpError && e.status === 429 ? e.message : "Processing unavailable. Please retry." });
      }
      throw e;
    }
    await transition(id, [session.status], { status: "processing", error: null });
    try {
      const { data: blob, error: dlErr } = await db.storage.from(RECORDINGS_BUCKET).download(session.audio_path);
      if (dlErr || !blob) throw new Error(`Audio not found in storage: ${dlErr?.message ?? "missing"}`);
      if (blob.size > MAX_AUDIO_BYTES) throw new HttpError(413, "Recording exceeds 20 MB. Use a shorter recording.");
      const audio = new Uint8Array(await blob.arrayBuffer());
      if (!matchesContainer(audio, session.audio_mime ?? "audio/webm")) {
        throw new HttpError(415, "Unsupported recording. Record again or enter the bill manually.");
      }
      if (audio.byteLength < 1000) throw new Error("Recording is empty");

      const [items, { data: aliasRows, error: aErr }] = await Promise.all([
        allItems((after, size) => db.from("items")
          .select("id, brand, vehicle_models, description, part_number, mrp, qty")
          .gt("id", after).order("id").limit(size)),
        db.from("item_aliases")
          .select("phrase, phrase_key, item_id, confirmations, approved_by_owner, rejected")
          .eq("rejected", false)
          .order("confirmations", { ascending: false })
          .limit(2000),
      ]);
      if (aErr) throw aErr;

      const catalogLines: CatalogLine[] = (items ?? []).map((i) => ({
        id: Number(i.id), brand: i.brand, vehicle_models: i.vehicle_models, description: i.description,
        part_number: i.part_number,
      }));
      if (catalogLines.length > FULL_CATALOG_PROMPT_MAX_ITEMS) {
        // TODO(P4): two-stage shortlist matching for large catalogs (see PLAN.md).
        console.warn(`[process] catalog has ${catalogLines.length} items; full-catalog prompt is getting large`);
      }
      const trusted = (aliasRows ?? [])
        .filter((a) => a.approved_by_owner || a.confirmations >= ALIAS_MIN_CONFIRMATIONS)
        .slice(0, MAX_PROMPT_ALIASES)
        .map((a) => ({ phrase: a.phrase, item_id: Number(a.item_id) }));

      const result = await extractFromAudio({
        audio,
        mimeType: session.audio_mime ?? "audio/webm",
        systemPrompt: SYSTEM_PROMPT,
        catalog: catalogLines,
        aliasText: buildAliasText(trusted),
        vocabularyHint: buildVocabularyHint(catalogLines),
      });

      const catalog = new Map<number, CatalogInfo>(
        (items ?? []).map((i) => [Number(i.id), {
          id: Number(i.id), brand: i.brand, description: i.description, vehicle_models: i.vehicle_models,
          part_number: i.part_number, mrp: Number(i.mrp), qty: i.qty,
        }]),
      );
      const aliases: AliasRow[] = (aliasRows ?? []).map((a) => ({ ...a, item_id: Number(a.item_id) }));
      const lines = resolveMentions(result.mentions, catalog, aliases);

      await transition(id, ["processing"], {
        status: "review",
        transcript: result.transcript,
        ai_items: lines,
        model_used: result.model_used,
        latency_ms: result.latency_ms,
      });

      return Response.json({ id, transcript: result.transcript, lines, model_used: result.model_used });
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) throw e;
      console.error("[sessions/process] recording processing failed");
      const invalid = e instanceof HttpError && (e.status === 413 || e.status === 415);
      const error = invalid ? e.message : "Could not process recording. Retry or enter the bill manually.";
      await transition(id, ["processing"], { status: "failed", error });
      if (invalid) throw e;
      throw new HttpError(502, error);
    }
  });
}

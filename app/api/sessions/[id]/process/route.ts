import { extractFromAudio } from "@/lib/ai";
import { buildAliasText, buildVocabularyHint, SYSTEM_PROMPT, type CatalogLine } from "@/lib/ai/prompt";
import {
  ALIAS_MIN_CONFIRMATIONS, FULL_CATALOG_PROMPT_MAX_ITEMS, MAX_PROMPT_ALIASES, RECORDINGS_BUCKET,
} from "@/lib/config";
import { resolveMentions, type AliasRow, type CatalogInfo } from "@/lib/matching/resolve";
import { handle, HttpError, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

export const maxDuration = 120;

/** Transcribe + extract items for a recording session, then store the AI proposal for review. */
export async function POST(req: Request, ctx: RouteContext<"/api/sessions/[id]/process">) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const { id } = await ctx.params;
    const db = supabaseAdmin();

    const { data: session } = await db.from("recording_sessions").select("*").eq("id", id).maybeSingle();
    if (!session) throw new HttpError(404, "Session not found");
    if (session.staff_id !== caller.id && caller.role !== "owner") throw new HttpError(403, "Not your session");
    if (!["uploaded", "failed", "review"].includes(session.status)) {
      throw new HttpError(409, `Session is ${session.status}`);
    }
    if (!session.audio_path) throw new HttpError(410, "Audio no longer available");

    await db.from("recording_sessions").update({ status: "processing", error: null }).eq("id", id);
    try {
      const { data: blob, error: dlErr } = await db.storage.from(RECORDINGS_BUCKET).download(session.audio_path);
      if (dlErr || !blob) throw new Error(`Audio not found in storage: ${dlErr?.message ?? "missing"}`);
      const audio = new Uint8Array(await blob.arrayBuffer());
      if (audio.byteLength < 1000) throw new Error("Recording is empty");

      const [{ data: items, error: iErr }, { data: aliasRows, error: aErr }] = await Promise.all([
        db.from("items")
          .select("id, brand, vehicle_models, description, part_number, customer_price, qty")
          .eq("active", true)
          .order("id"),
        db.from("item_aliases")
          .select("phrase, phrase_key, item_id, confirmations, approved_by_owner, rejected")
          .eq("rejected", false)
          .order("confirmations", { ascending: false })
          .limit(2000),
      ]);
      if (iErr) throw iErr;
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
          customer_price: Number(i.customer_price), qty: i.qty,
        }]),
      );
      const aliases: AliasRow[] = (aliasRows ?? []).map((a) => ({ ...a, item_id: Number(a.item_id) }));
      const lines = resolveMentions(result.mentions, catalog, aliases);

      await db.from("recording_sessions").update({
        status: "review",
        transcript: result.transcript,
        ai_items: lines,
        model_used: result.model_used,
        latency_ms: result.latency_ms,
      }).eq("id", id);

      return Response.json({ id, transcript: result.transcript, lines, model_used: result.model_used });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.from("recording_sessions").update({ status: "failed", error: msg.slice(0, 1000) }).eq("id", id);
      throw new HttpError(502, msg);
    }
  });
}

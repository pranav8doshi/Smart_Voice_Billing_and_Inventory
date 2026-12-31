import { connection } from "next/server";
import { RECORDINGS_BUCKET } from "@/lib/config";
import { supabaseAdmin } from "@/lib/server/supabase";

export const maxDuration = 60;

/**
 * Daily (vercel.json cron): delete audio past audio_expires_at via the Storage API
 * (never SQL-delete storage.objects — that orphans files). Also keeps Supabase from pausing.
 */
export async function GET(req: Request) {
  await connection();
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = supabaseAdmin();
  const { data: expired, error } = await db
    .from("recording_sessions")
    .select("id, audio_path")
    .not("audio_path", "is", null)
    .lt("audio_expires_at", new Date().toISOString())
    .limit(1000);
  if (error) return Response.json({ error: "Could not list expired recordings" }, { status: 500 });

  let deleted = 0;
  for (let i = 0; i < (expired ?? []).length; i += 100) {
    const batch = expired!.slice(i, i + 100);
    const { error: rmErr } = await db.storage.from(RECORDINGS_BUCKET).remove(batch.map((s) => s.audio_path!));
    if (rmErr) return Response.json({ error: "Recording cleanup failed", deleted }, { status: 500 });
    const { error: clearError } = await db.from("recording_sessions").update({ audio_path: null }).in("id", batch.map((s) => s.id));
    if (clearError) return Response.json({ error: "Could not clear recording paths", deleted }, { status: 500 });
    deleted += batch.length;
  }

  // Sessions abandoned before review (never submitted) for > 1 day → discarded.
  const { error: discardError } = await db.from("recording_sessions")
    .update({ status: "discarded" })
    .in("status", ["uploaded", "failed", "review", "processing"])
    .lt("created_at", new Date(Date.now() - 86_400_000).toISOString());

  if (discardError) return Response.json({ error: "Could not discard old sessions", deleted }, { status: 500 });
  return Response.json({ deleted });
}

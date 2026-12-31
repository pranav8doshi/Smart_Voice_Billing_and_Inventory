import { z } from "zod";
import { AUDIO_RETENTION_DAYS, MAX_RECORDING_SECONDS, RECORDINGS_BUCKET } from "@/lib/config";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin, takeQuota } from "@/lib/server/supabase";

const Body = z.object({
  mime: z.string().trim().toLowerCase().max(100)
    .regex(/^audio\/(webm|ogg|mp4)(;\s*codecs=["a-z0-9._-]+)?$/, "Unsupported audio format")
    .default("audio/webm"),
  duration_s: z.number().positive().max(MAX_RECORDING_SECONDS + 30),
});

/** Create a recording session and a signed URL the phone uploads the audio to directly. */
export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const body = await readBody(req, Body);
    await takeQuota(caller.id, "recording");
    const db = supabaseAdmin();

    const ext = body.mime.includes("mp4") ? "m4a" : body.mime.includes("ogg") ? "ogg" : "webm";
    const now = new Date();
    const { data: session, error } = await db
      .from("recording_sessions")
      .insert({
        staff_id: caller.id,
        audio_mime: body.mime,
        duration_s: body.duration_s,
        status: "uploaded",
        audio_expires_at: new Date(now.getTime() + AUDIO_RETENTION_DAYS * 86_400_000).toISOString(),
      })
      .select("id")
      .single();
    if (error || !session) throw new HttpError(500, error?.message ?? "Could not create session");

    const path = `${now.toISOString().slice(0, 10)}/${session.id}.${ext}`;
    const { data: signed, error: sErr } = await db.storage.from(RECORDINGS_BUCKET).createSignedUploadUrl(path);
    if (sErr || !signed) throw new HttpError(500, sErr?.message ?? "Could not create upload URL");

    const { error: pathError } = await db.from("recording_sessions").update({ audio_path: path }).eq("id", session.id).select("id").single();
    if (pathError) throw pathError;
    return Response.json({ id: session.id, path, token: signed.token });
  });
}

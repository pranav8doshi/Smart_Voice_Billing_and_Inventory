import { z } from "zod";
import { HttpError, supabaseAdmin, type Caller } from "./supabase";

export async function getSession(id: string, caller: Caller) {
  if (!z.uuid().safeParse(id).success) throw new HttpError(400, "Invalid session ID");
  const { data, error } = await supabaseAdmin().from("recording_sessions")
    .select("staff_id, status, audio_path, audio_mime").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Session not found");
  if (data.staff_id !== caller.id && caller.role !== "owner") throw new HttpError(403, "Not your session");
  return data;
}

// Check the current state in the write itself. AI requests may finish after a cancellation.
export async function transition(id: string, from: string[], patch: { status: string } & Record<string, unknown>) {
  const { data, error } = await supabaseAdmin().from("recording_sessions")
    .update(patch).eq("id", id).in("status", from).select("id").maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(409, "Session changed. Refresh before trying again.");
}

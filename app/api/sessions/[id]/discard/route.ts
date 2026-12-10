import { handle, HttpError, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

/** Cancel a voice bill before it is submitted: the session is marked discarded (no bill, no stock change). */
export async function POST(req: Request, ctx: RouteContext<"/api/sessions/[id]/discard">) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const { id } = await ctx.params;
    const db = supabaseAdmin();
    const { data: session } = await db.from("recording_sessions").select("staff_id, status").eq("id", id).maybeSingle();
    if (!session) throw new HttpError(404, "Session not found");
    if (session.staff_id !== caller.id && caller.role !== "owner") throw new HttpError(403, "Not your session");
    if (session.status === "submitted") throw new HttpError(409, "This bill was already saved");
    await db.from("recording_sessions").update({ status: "discarded" }).eq("id", id);
    return Response.json({ ok: true });
  });
}

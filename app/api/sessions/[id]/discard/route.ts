import { handle, HttpError, requireCaller } from "@/lib/server/supabase";
import { getSession, transition } from "@/lib/server/sessions";

/** Cancel a voice bill before it is submitted: the session is marked discarded (no bill, no stock change). */
export async function POST(req: Request, ctx: RouteContext<"/api/sessions/[id]/discard">) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const { id } = await ctx.params;
    const session = await getSession(id, caller);
    if (session.status === "submitted") throw new HttpError(409, "This bill was already saved");
    await transition(id, ["uploaded", "processing", "failed", "review", "discarded"], { status: "discarded" });
    return Response.json({ ok: true });
  });
}

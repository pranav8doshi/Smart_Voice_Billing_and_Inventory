import { handle, HttpError, requireCaller } from "@/lib/server/supabase";
import { getSession, transition } from "@/lib/server/sessions";

/** Keep the recording attached so submit_bill still enforces one bill per session. */
export async function POST(req: Request, ctx: RouteContext<"/api/sessions/[id]/manual">) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const { id } = await ctx.params;
    const session = await getSession(id, caller);
    if (session.status === "failed") {
      await transition(id, ["failed"], { status: "review", error: null });
    } else if (session.status !== "review") {
      throw new HttpError(409, "Session changed. Refresh before trying again.");
    }
    return Response.json({ ok: true });
  });
}

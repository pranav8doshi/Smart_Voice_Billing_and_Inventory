import { z } from "zod";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

const Body = z.object({ expires: z.number().int(), email: z.string().max(254).email() });

// Only the signed-in recipient can dismiss the proposal. This never changes a login.
export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req);
    const body = await readBody(req, Body);
    const admin = supabaseAdmin().auth.admin;
    const { data } = await admin.getUserById(caller.id);
    const pending = data.user?.app_metadata.team_email_request;
    if (!pending || pending.from !== data.user?.email || pending.to !== body.email ||
        pending.expires !== body.expires || body.expires <= Date.now())
      throw new HttpError(409, "Email request changed or expired.");
    const { error } = await admin.updateUserById(caller.id, { app_metadata: { team_email_request: null } });
    if (error) throw new HttpError(503, "Could not clear the request.");
    return Response.json({ ok: true });
  });
}

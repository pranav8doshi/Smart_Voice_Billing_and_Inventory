import { z } from "zod";
import { confirmOwner } from "@/lib/server/ownerPassword";
import { issueEditProof } from "@/lib/server/teamEdit";
import { handle, readBody, requireCaller } from "@/lib/server/supabase";

const Body = z.object({ user_id: z.string().uuid(), currentPassword: z.string().min(1).max(256) });

export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req, { owner: true });
    const body = await readBody(req, Body);
    await confirmOwner(caller.id, body.currentPassword);
    return Response.json({ proof: issueEditProof(req, caller.id, body.user_id) },
      { headers: { "Cache-Control": "no-store" } });
  });
}

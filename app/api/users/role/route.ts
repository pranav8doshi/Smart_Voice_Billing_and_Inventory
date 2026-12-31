import { z } from "zod";
import { confirmOwner } from "@/lib/server/ownerPassword";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

const Body = z.object({
  user_id: z.string().uuid(),
  role: z.enum(["owner", "staff"]),
  password: z.string().min(1).max(72), // the calling owner's own password, to confirm
});

/**
 * An owner makes someone a co-owner, or removes owner rights (back to staff).
 * Requires the caller's password. The DB trigger guard_last_owner() refuses to leave the shop without an owner.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req, { owner: true });
    const body = await readBody(req, Body);
    const db = supabaseAdmin();

    await confirmOwner(caller.id, body.password);

    const { data: changed, error } = await db.rpc("change_shop_role", {
      actor: caller.id, target: body.user_id, requested: body.role,
    });
    if (error) {
      if (error.code === "42501") throw new HttpError(403, "Owner access required.");
      if (error.code === "P0002") throw new HttpError(404, "User not found.");
      if (error.code === "22023") throw new HttpError(400, "Enable this login before making them owner.");
      if (/at least one owner/i.test(error.message)) throw new HttpError(400, "Make someone else owner first.");
      throw error;
    }
    if (!changed) return Response.json({ ok: true, unchanged: true });

    // Keep auth app_metadata in step (informational; the profile row is what grants access).
    const { data: tu } = await db.auth.admin.getUserById(body.user_id);
    if (tu.user) {
      await db.auth.admin.updateUserById(body.user_id, {
        app_metadata: { ...tu.user.app_metadata, shop_role: body.role },
      });
    }
    return Response.json({ ok: true });
  });
}

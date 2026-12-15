import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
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

    // Re-confirm the caller's password with a throwaway, non-persistent client.
    const { data: me } = await db.auth.admin.getUserById(caller.id);
    const email = me.user?.email;
    if (!email) throw new HttpError(400, "Your account has no email");
    const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const check = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, publishable!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: pwErr } = await check.auth.signInWithPassword({ email, password: body.password });
    if (pwErr) throw new HttpError(403, "Your password is wrong");
    await check.auth.signOut({ scope: "local" }).catch(() => {});

    const { data: target } = await db.from("profiles").select("role, disabled, name").eq("user_id", body.user_id).maybeSingle();
    if (!target) throw new HttpError(404, "User not found");
    if (target.role === body.role) return Response.json({ ok: true, unchanged: true });
    if (body.role === "owner" && target.disabled) throw new HttpError(400, "Enable this login before making them owner");

    const { error: upErr } = await db.from("profiles").update({ role: body.role }).eq("user_id", body.user_id);
    if (upErr) {
      const msg = /at least one owner/i.test(upErr.message)
        ? "The shop must always have at least one owner. Make someone else owner first."
        : upErr.message;
      throw new HttpError(400, msg);
    }

    // Keep auth app_metadata in step (informational; the profile row is what grants access).
    const { data: tu } = await db.auth.admin.getUserById(body.user_id);
    if (tu.user) {
      await db.auth.admin.updateUserById(body.user_id, {
        app_metadata: { ...tu.user.app_metadata, shop_role: body.role },
      });
    }
    await db.from("role_changes").insert({
      user_id: body.user_id, old_role: target.role, new_role: body.role, changed_by: caller.id,
    });
    return Response.json({ ok: true });
  });
}

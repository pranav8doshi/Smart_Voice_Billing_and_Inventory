import { passwordError } from "@/lib/validation";
import { z } from "zod";
import { confirmOwner } from "@/lib/server/ownerPassword";
import { requireEditProof } from "@/lib/server/teamEdit";
import { screenPassword } from "@/lib/passwordScreen";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

const BAN_FOREVER = "876000h"; // ~100 years

const NewPassword = z.string().superRefine((password, ctx) => {
  const message = passwordError(password);
  if (message) ctx.addIssue({ code: "custom", message });
});

const CreateBody = z.object({
  currentPassword: z.string().min(1).max(256),
  name: z.string().trim().min(1).max(60),
  email: z.string().trim().toLowerCase().max(254).email(),
  password: NewPassword,
});

const PatchBody = z.object({
  user_id: z.string().uuid(),
  name: z.string().trim().min(1).max(60).optional(),
  password: NewPassword.optional(),
  email: z.string().trim().toLowerCase().max(254).email().optional(),
  disabled: z.boolean().optional(),
  proof: z.string().min(1).max(128).optional(),
});

async function verifyNewPassword(password: string) {
  const issue = await screenPassword(password);
  if (issue) throw new HttpError(400, issue);
}

export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req, { owner: true });
    const body = await readBody(req, CreateBody);
    await confirmOwner(caller.id, body.currentPassword);
    await verifyNewPassword(body.password);
    const db = supabaseAdmin();

    const { data, error } = await db.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true,
      user_metadata: { name: body.name },
      app_metadata: { shop_role: "staff" },
    });
    if (error || !data.user) throw new HttpError(400, "Could not create login. Check the email or edit the existing login.");
    const userId = data.user.id;
    const { error: pErr } = await db
      .from("profiles")
      .upsert({ user_id: userId, name: body.name, role: "staff", disabled: false }, { onConflict: "user_id" });
    if (pErr) throw new HttpError(500, pErr.message);
    return Response.json({ id: userId });
  });
}

/** Owner lists shop users with login status. */
export async function GET(req: Request) {
  return handle(async () => {
    await requireCaller(req, { owner: true });
    const db = supabaseAdmin();
    const { data: profiles, error } = await db
      .from("profiles")
      .select("user_id, name, role, disabled, created_at")
      .order("created_at");
    if (error) throw new HttpError(500, error.message);
    const users = await Promise.all(
      (profiles ?? []).map(async (p) => {
        const { data } = await db.auth.admin.getUserById(p.user_id);
        return { ...p, email: data.user?.email ?? "", last_sign_in_at: data.user?.last_sign_in_at ?? null };
      }),
    );
    // Recent owner/staff role changes (audit). Ignore if the table doesn't exist yet (0007 not run).
    const { data: changes } = await db
      .from("role_changes")
      .select("user_id, old_role, new_role, changed_by, created_at")
      .order("created_at", { ascending: false })
      .limit(20);
    const nameOf = new Map((profiles ?? []).map((p) => [p.user_id, p.name]));
    const history = (changes ?? []).map((c) => ({
      who: nameOf.get(c.user_id) ?? "removed user",
      by: c.changed_by ? nameOf.get(c.changed_by) ?? "removed user" : "system",
      from: c.old_role, to: c.new_role, at: c.created_at,
    }));
    return Response.json({ users, history });
  });
}

/** Owner edits a login: rename, reset password, disable/enable (staff only). Role changes: /api/users/role. */
export async function PATCH(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req, { owner: true });
    const body = await readBody(req, PatchBody);
    const db = supabaseAdmin();

    const { data: prof } = await db.from("profiles").select("role").eq("user_id", body.user_id).maybeSingle();
    if (!prof) throw new HttpError(404, "User not found");
    if (prof.role === "owner" && body.password) {
      throw new HttpError(403, "Owners must change their own password in Security.");
    }
    requireEditProof(req, caller.id, body.user_id, body.proof ?? "");
    if (body.email) {
      if (body.name || body.password || body.disabled !== undefined)
        throw new HttpError(400, "Request a team member's email change separately.");
      const { data } = await db.auth.admin.getUserById(body.user_id);
      if (!data.user?.email || data.user.email === body.email) throw new HttpError(400, "Enter a different email address.");
      // Only the account holder can initiate the actual email update through Supabase Auth.
      if (body.user_id === caller.id) return Response.json({ ok: true, self: true });
      const { error } = await db.auth.admin.updateUserById(body.user_id, {
        app_metadata: { team_email_request: {
          from: data.user.email, to: body.email, expires: Date.now() + 86400000,
        } },
      });
      if (error) throw new HttpError(400, "Could not request an email change.");
      return Response.json({ ok: true });
    }
    if (body.password) await verifyNewPassword(body.password);
    if (prof.role === "owner" && body.disabled !== undefined) {
      throw new HttpError(400, "Owners can't be disabled. Remove their owner rights first (they become staff).");
    }
    if (body.user_id === caller.id && body.disabled) throw new HttpError(400, "You can't disable yourself");

    const authPatch: Parameters<typeof db.auth.admin.updateUserById>[1] = {};
    if (body.password) authPatch.password = body.password;
    if (body.name) authPatch.user_metadata = { name: body.name };
    if (body.disabled !== undefined) authPatch.ban_duration = body.disabled ? BAN_FOREVER : "none";
    if (Object.keys(authPatch).length) {
      const { error } = await db.auth.admin.updateUserById(body.user_id, authPatch);
      if (error) throw new HttpError(400, error.message);
    }
    // Disabling = auth ban (no new logins/refresh) + profiles.disabled (RLS/RPCs reject immediately).

    const profPatch: { name?: string; disabled?: boolean } = {};
    if (body.name) profPatch.name = body.name;
    if (body.disabled !== undefined) profPatch.disabled = body.disabled;
    if (Object.keys(profPatch).length) {
      const { error } = await db.from("profiles").update(profPatch).eq("user_id", body.user_id);
      if (error) throw new HttpError(500, error.message);
    }
    return Response.json({ ok: true });
  });
}

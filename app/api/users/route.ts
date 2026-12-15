import { passwordError } from "@/lib/validation";
import { z } from "zod";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

const BAN_FOREVER = "876000h"; // ~100 years

const NewPassword = z.string().superRefine((password, ctx) => {
  const message = passwordError(password);
  if (message) ctx.addIssue({ code: "custom", message });
});

const CreateBody = z.object({
  name: z.string().trim().min(1).max(60),
  email: z.string().trim().toLowerCase().max(254).email(),
  password: NewPassword,
});

const PatchBody = z.object({
  user_id: z.string().uuid(),
  name: z.string().trim().min(1).max(60).optional(),
  password: NewPassword.optional(),
  disabled: z.boolean().optional(),
});

async function findUserByEmail(db: SupabaseClient, email: string): Promise<User | null> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new HttpError(500, error.message);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * Owner adds a staff login. Creates the auth user (or adopts an existing one with that email),
 * then writes the staff profile directly — Supabase sets app_metadata after the auth insert,
 * so the DB trigger can't be relied on for staff.
 */
export async function POST(req: Request) {
  return handle(async () => {
    await requireCaller(req, { owner: true });
    const body = await readBody(req, CreateBody);
    const db = supabaseAdmin();

    let userId: string;
    const { data, error } = await db.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true,
      user_metadata: { name: body.name },
      app_metadata: { shop_role: "staff" },
    });
    if (data?.user) {
      userId = data.user.id;
    } else {
      const existing = /already|registered|exists/i.test(error?.message ?? "") ? await findUserByEmail(db, body.email) : null;
      if (!existing) throw new HttpError(400, error?.message ?? "Could not create user");
      const { data: prof, error: lookupError } = await db.from("profiles").select("role").eq("user_id", existing.id).maybeSingle();
      if (lookupError) throw new HttpError(500, "Could not verify the existing account");
      if (prof?.role === "staff") throw new HttpError(409, "Staff login already exists. Edit it in Manage Team.");
      if (prof?.role === "owner") throw new HttpError(400, "That email is the owner account");
      const { error: upErr } = await db.auth.admin.updateUserById(existing.id, {
        password: body.password,
        email_confirm: true,
        user_metadata: { ...existing.user_metadata, name: body.name },
        app_metadata: { ...existing.app_metadata, shop_role: "staff" },
        ban_duration: "none",
      });
      if (upErr) throw new HttpError(400, upErr.message);
      userId = existing.id;
    }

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
    if (prof.role === "owner" && body.disabled) {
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

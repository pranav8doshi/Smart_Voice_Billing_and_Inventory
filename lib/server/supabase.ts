import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let admin: SupabaseClient | null = null;

/** Service-role client. Bypasses RLS — only use after checking the caller's identity/role. */
export function supabaseAdmin(): SupabaseClient {
  if (!admin) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    // Secret key (sb_secret_…); legacy service_role key still accepted until Supabase retires it.
    const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY");
    admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return admin;
}

export type Caller = { id: string; role: "owner" | "staff"; name: string };

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Resolve the signed-in user from `Authorization: Bearer <access token>`; throws 401/403. */
export async function requireCaller(req: Request, opts: { owner?: boolean } = {}): Promise<Caller> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Not signed in");
  const db = supabaseAdmin();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Invalid session");
  const { data: profile } = await db
    .from("profiles")
    .select("role, name, disabled")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (!profile) throw new HttpError(403, "No shop profile for this user");
  if (profile.disabled) throw new HttpError(403, "This login has been disabled by the owner");
  if (opts.owner && profile.role !== "owner") throw new HttpError(403, "Owner only");
  return { id: data.user.id, role: profile.role, name: profile.name };
}

/** Wrap a route handler body: converts thrown errors into JSON responses. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
    console.error(e);
    const msg = e instanceof Error ? e.message : "Server error";
    return Response.json({ error: msg }, { status: 500 });
  }
}

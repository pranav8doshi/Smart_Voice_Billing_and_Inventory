import "server-only";
import { z } from "zod";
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
  constructor(public status: number, message: string, public retryAfter?: number) {
    super(message);
  }
}

type LimitedAction = "confirm_owner" | "recording" | "transcribe" | "bill_upload" | "bill_scan";

/** Only pass a verified caller ID. The database serializes concurrent requests from all devices. */
export async function takeQuota(actor: string, action: LimitedAction, units = 1) {
  const { data, error } = await supabaseAdmin().rpc("take_shop_quota", { actor, action_name: action, units });
  if (error?.code === "42501") throw new HttpError(403, "Access denied.");
  if (error || !Number.isSafeInteger(data) || data < 0) throw new HttpError(503, "Request limit unavailable.");
  if (data > 0) throw new HttpError(429, `Too many requests. Try again in ${data} seconds.`, data);
}

/** Resolve the signed-in user from `Authorization: Bearer <access token>`; throws 401/403. */
export async function requireCaller(req: Request, opts: { owner?: boolean } = {}): Promise<Caller> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Not signed in");
  const db = supabaseAdmin();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Invalid session");
  const callerDb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!,
    { accessToken: async () => token });
  const membership = await callerDb.rpc(opts.owner ? "is_owner" : "is_member");
  if (membership.error) throw new HttpError(503, "Could not verify session");
  if (membership.data !== true) throw new HttpError(403, opts.owner ? "An active owner login is required." : "Session expired or login disabled");
  const { data: profile, error: lookupError } = await db
    .from("profiles")
    .select("role, name, disabled")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (lookupError) throw new HttpError(500, "Could not check shop access");
  if (!profile || !["owner", "staff"].includes(profile.role)) throw new HttpError(403, "No shop profile for this user");
  if (profile.disabled) throw new HttpError(403, "This login has been disabled by the owner");
  if (opts.owner && profile.role !== "owner") throw new HttpError(403, "Owner only");
  return { id: data.user.id, role: profile.role, name: profile.name };
}

export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  // These endpoints accept small metadata objects. Files go directly to private storage.
  const limit = 16 * 1024;
  if (Number(req.headers.get("content-length")) > limit) throw new HttpError(413, "Request too large.");
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError(400, "Missing JSON body");
  const bytes = new Uint8Array(limit);
  let size = 0;
  let body: unknown;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > limit) {
        void reader.cancel().catch(() => {});
        throw new HttpError(413, "Request too large.");
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Invalid JSON body");
  } finally {
    reader.releaseLock();
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `Invalid ${issue.path.join(".") || "request"}: ${issue.message}`);
  }
  return parsed.data;
}

/** Wrap a route handler body: converts thrown errors into JSON responses. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError && e.status < 500) return Response.json({ error: e.message }, {
      status: e.status, headers: e.retryAfter ? { "Retry-After": String(e.retryAfter) } : undefined,
    });
    const status = e instanceof HttpError ? e.status : 500;
    // Provider exceptions may contain signed URLs, customer data or credentials.
    console.error("[api] request failed", status);
    const error = status === 502 ? "Processing failed. Please retry or use manual entry." : "Server error. Please retry.";
    return Response.json({ error }, { status });
  }
}

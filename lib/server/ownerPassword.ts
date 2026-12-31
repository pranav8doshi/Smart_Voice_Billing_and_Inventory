import "server-only";
import { createClient } from "@supabase/supabase-js";
import { HttpError, supabaseAdmin, takeQuota } from "./supabase";

export async function confirmOwner(id: string, password: string) {
  await takeQuota(id, "confirm_owner");
  const { data } = await supabaseAdmin().auth.admin.getUserById(id);
  const email = data.user?.email;
  if (!email) throw new HttpError(403, "Unable to verify this account.");
  const check = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await check.auth.signInWithPassword({ email, password });
  if (result.error?.status === 429) throw new HttpError(429, "Too many attempts. Try again later.");
  if (result.error) throw new HttpError(403, "Could not confirm your password.");
  const logout = await check.auth.signOut({ scope: "local" });
  if (logout.error) throw new HttpError(503, "Could not finish verification.");
  if (result.data.user?.id !== id) throw new HttpError(403, "Could not confirm your password.");
}

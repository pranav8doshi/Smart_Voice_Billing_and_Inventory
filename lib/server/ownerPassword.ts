import "server-only";
import { createClient } from "@supabase/supabase-js";
import { HttpError, supabaseAdmin } from "./supabase";

export async function confirmOwner(id: string, password: string) {
  const { data } = await supabaseAdmin().auth.admin.getUserById(id);
  const email = data.user?.email;
  if (!email) throw new HttpError(403, "Unable to verify this account.");
  const check = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await check.auth.signInWithPassword({ email, password });
  if (result.error?.status === 429) throw new HttpError(429, "Too many attempts. Try again later.");
  if (result.error || result.data.user?.id !== id) throw new HttpError(403, "Could not confirm your password.");
  await check.auth.signOut({ scope: "local" });
}

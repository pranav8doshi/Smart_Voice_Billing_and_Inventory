// EMERGENCY: make an account an owner (and unblock it) when no owner can log in.
// Runs on your computer with the Supabase secret key from .env — no app login needed.
//
// Usage:
//   npm run recover:owner -- someone@example.com                      # existing account → owner
//   npm run recover:owner -- someone@example.com --password  # also set a new password
//   (if the email has no account yet, --password is required and the account is created)
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { screenPassword } from "../lib/passwordScreen";
import { z } from "zod";
import { passwordError } from "../lib/validation";
import { config } from "dotenv";
import { createClient, type User } from "@supabase/supabase-js";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const email = process.argv.slice(2).find((a) => !a.startsWith("--"))?.trim().toLowerCase();
  if (process.argv.some(a => a.startsWith("--password="))) throw new Error("Use --password without a value to enter it privately.");
  let password: string | undefined;
  if (process.argv.includes("--password")) {
    if (!process.stdin.isTTY) throw new Error("Open an interactive terminal to enter the password.");
    const reader = createInterface({ input: process.stdin, output: new Writable({ write(_chunk, _encoding, done) { done(); } }), terminal: true });
    try {
      console.log("Enter the new password (hidden)");
      password = await reader.question("");
      console.log("Repeat it (hidden)");
      if (await reader.question("") !== password) throw new Error("Passwords differ.");
    } finally { reader.close(); }
  }
  if (!email || !z.email().safeParse(email).success || email.length > 254) throw new Error("Usage: npm run recover:owner -- email@example.com [--password]");
  const issue = password === undefined ? null : passwordError(password);
  if (issue) throw new Error(issue);
  if (password) {
    const warning = await screenPassword(password);
    if (warning) throw new Error(warning);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  let user: User | null = null;
  for (let page = 1; page <= 50 && !user; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    user = data.users.find((u) => u.email?.toLowerCase() === email) ?? null;
    if (data.users.length < 200) break;
  }

  if (!user) {
    if (!password) throw new Error(`No account for ${email}. Add --password to create it.`);
    const { data, error } = await db.auth.admin.createUser({
      email, password, email_confirm: true, app_metadata: { shop_role: "owner" },
      user_metadata: { name: email.split("@")[0] },
    });
    if (error) throw error;
    user = data.user;
    console.log(`Created account ${email}`);
  } else {
    const { error } = await db.auth.admin.updateUserById(user.id, {
      ban_duration: "none",
      email_confirm: true,
      app_metadata: { ...user.app_metadata, shop_role: "owner" },
      ...(password ? { password } : {}),
    });
    if (error) throw error;
    console.log(`Unblocked ${email}${password ? " and set a new password" : ""}`);
  }

  const { data: before } = await db.from("profiles").select("role").eq("user_id", user.id).maybeSingle();
  const { error: pErr } = await db.from("profiles").upsert(
    { user_id: user.id, name: (user.user_metadata?.name as string) ?? email.split("@")[0], role: "owner", disabled: false },
    { onConflict: "user_id" },
  );
  if (pErr) throw pErr;
  await db.from("role_changes").insert({ user_id: user.id, old_role: before?.role ?? "none", new_role: "owner", changed_by: null });

  console.log(`✔ ${email} is now an OWNER. Log in to the app with this email${password ? " and the new password" : ""}.`);
}

main().catch((e) => {
  console.error("✖", e instanceof Error ? e.message : e);
  process.exit(1);
});

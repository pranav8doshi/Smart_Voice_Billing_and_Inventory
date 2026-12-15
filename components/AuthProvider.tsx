"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Icon, Logo } from "./Icon";
import { APP_NAME, SHOP_NAME } from "@/lib/config";

export type Profile = { user_id: string; name: string; role: "owner" | "staff" };
type AuthState = { session: Session; profile: Profile; signOut: () => Promise<void> };

const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);
  // Error is tied to the user it happened for, so logging in as someone else never shows a stale error.
  const [profileError, setProfileError] = useState<{ userId: string; message: string } | null>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    supabaseBrowser()
      .from("profiles")
      .select("user_id, name, role, disabled")
      .eq("user_id", session.user.id)
      .abortSignal(controller.signal)
      .maybeSingle()
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setProfileError({ userId: session.user.id, message: error.message });
        else if (!data) setProfileError({ userId: session.user.id, message: "" });
        else if (data.disabled) setProfileError({ userId: session.user.id, message: "This login has been disabled by the owner." });
        else {
          setProfileError(null);
          setProfile(data as Profile);
        }
      });
    return () => controller.abort();
  }, [session]);

  const signOut = async () => {
    await supabaseBrowser().auth.signOut();
  };

  if (session === undefined) return <FullScreen>Loading…</FullScreen>;
  if (!session) return <LoginForm />;
  if (profileError && profileError.userId === session.user.id) {
    return (
      <FullScreen>
        <div className="max-w-sm space-y-3">
          <h1 className="text-xl font-bold">This account can&apos;t use the shop app</h1>
          <p className="text-sm text-slate-600">
            Logged in as <b>{session.user.email}</b>.{" "}
            {profileError.message
              ? <>Error: {profileError.message}</>
              : <>This login was not added by the shop owner. Ask the owner to create your staff login in <b>Manage Team</b>, then log in with that.</>}
          </p>
          <button className="btn-primary w-full" onClick={signOut}>Log out and use another account</button>
        </div>
      </FullScreen>
    );
  }
  if (!profile || profile.user_id !== session.user.id) return <FullScreen>Loading…</FullScreen>;
  return <AuthContext.Provider value={{ session, profile, signOut }}>{children}</AuthContext.Provider>;
}

function FullScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center">
      {children === "Loading…" ? (
        <>
          <Logo size={44} />
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" aria-label="Loading" />
        </>
      ) : children}
    </div>
  );
}

function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);

  // Log in only. Owners are set up in Supabase; staff logins are created by an owner in Manage Team.
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
    if (error) setMsg(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
    setBusy(false);
  }

  return (
    <div className="grid min-h-dvh grid-cols-1 bg-slate-50 lg:grid-cols-[1.1fr_1fr]">
      {/* Laptop: brand panel */}
      <section className="relative hidden overflow-hidden bg-emerald-800 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -top-24 -right-24 h-96 w-96 rounded-full bg-emerald-700/60" aria-hidden />
        <div className="absolute -bottom-32 -left-20 h-80 w-80 rounded-full bg-emerald-900/50" aria-hidden />
        <div className="relative flex items-center gap-3">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
            <Icon name="mic" size={24} />
          </span>
          <span className="text-lg font-semibold tracking-tight">{APP_NAME}</span>
        </div>
        <div className="relative max-w-md space-y-5">
          <h2 className="text-4xl leading-tight font-semibold tracking-tight">Speak the parts. Get the bill.</h2>
          <ul className="space-y-3 text-emerald-50">
            {["Voice billing in Hindi, Marathi and English", "Live stock with low-stock alerts", "Supplier bills read from a photo"].map((t) => (
              <li key={t} className="flex items-center gap-3"><Icon name="check" size={18} className="text-emerald-300" />{t}</li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-emerald-200">{SHOP_NAME}</p>
      </section>

      {/* Form */}
      <section className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div className="space-y-3 text-center lg:text-left">
            <div className="flex justify-center lg:hidden"><Logo size={48} /></div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Welcome back</h1>
              <p className="mt-1 text-[15px] text-slate-500">Log in to <span className="lg:hidden">{APP_NAME}</span><span className="hidden lg:inline">continue</span></p>
            </div>
          </div>
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <label className="block text-sm font-medium text-slate-700">Email
              <input className="input mt-1.5" type="email" placeholder="you@example.com" autoComplete="username"
                value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            <label className="block text-sm font-medium text-slate-700">Password / PIN
              <div className="relative mt-1.5">
                <input className="input pr-16" type={showPw ? "text" : "password"} autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
                <button type="button" onClick={() => setShowPw((v) => !v)}
                  className="absolute inset-y-0 right-1.5 my-auto h-8 rounded-md px-2 text-xs font-medium text-slate-600 hover:bg-slate-100">
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
            </label>
            {msg && (
              <p className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                <Icon name="alert" size={16} />{msg}
              </p>
            )}
            <button className="btn-primary w-full" disabled={busy}>
              {busy ? "Logging in…" : <>Log in <Icon name="arrowRight" size={18} /></>}
            </button>
          </div>
          <p className="text-center text-sm text-slate-500">No login? Ask the shop owner to add you in Manage Team.</p>
        </form>
      </section>
    </div>
  );
}

"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Icon, Logo } from "./Icon";
import { APP_NAME, SHOP_NAME } from "@/lib/config";
import { AuthenticatorCode } from "./AuthenticatorCode";
import { AccountSecurity } from "./AccountSecurity";
import { ForgotPassword, ResetPassword, recoveryLink, type RecoveryLink } from "./PasswordControls";
import { recordFailure } from "@/lib/loginWarnings";
import { clearRecentItems } from "@/lib/recentItems";

export type Profile = { user_id: string; name: string; role: "owner" | "staff" };
type AuthState = { session: Session; profile: Profile; signOut: () => Promise<void> };

const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [recovery,setRecovery]=useState<RecoveryLink|null>();
  useEffect(()=>{
    const url=new URL(window.location.href);
    const hash=new URLSearchParams(url.hash.slice(1));
    // Email confirmations must never replace the active operator's session.
    if (hash.get("type")==="email_change" || (url.pathname==="/security" && hash.has("error"))) {
      window.history.replaceState(window.history.state,"",url.pathname);
    }
    const callback=url.pathname==="/" && (url.searchParams.has("code")||url.searchParams.has("error")||hash.has("error")||hash.get("type")==="recovery");
    const link=callback?recoveryLink(url):null;
    let active=true;
    queueMicrotask(()=>{
      if(!active)return;
      if(callback)window.history.replaceState(window.history.state,"","/");
      setRecovery(link);
    });
    return ()=>{active=false;};
  },[]);
  if(recovery===undefined)return <FullScreen>Loading…</FullScreen>;
  if(recovery)return <FullScreen><ResetPassword link={recovery}/></FullScreen>;
  return <ShopSession>{children}</ShopSession>;
}

function ShopSession({children}:{children:ReactNode}) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [challenge, setChallenge] = useState<{ userId: string; id: string } | null>(null);
  const [setupUser,setSetupUser] = useState<string | null>(null);
  // Error is tied to the user it happened for, so logging in as someone else never shows a stale error.
  const [profileError, setProfileError] = useState<{ userId: string; message: string } | null>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") clearRecentItems();
      if (!s) {
        setSetupUser(null);
        setChallenge(null);
        setProfile(null);
        setProfileError(null);
      }
      setSession(s);
    });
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
      .then(async ({ data, error }) => {
        if (controller.signal.aborted) return;
        const factor = session.user.factors?.find(f => f.factor_type === "totp" && f.status === "verified");
        if (factor) {
          const level = await supabaseBrowser().auth.mfa.getAuthenticatorAssuranceLevel().catch(() => null);
          if (controller.signal.aborted) return;
          if (level?.data?.currentLevel !== "aal2") {
            setChallenge({ userId: session.user.id, id: factor.id });
            return;
          }
        }
        setChallenge(null);
        if (!data && !error && !factor) {
          const setup = await supabaseBrowser().rpc("owner_setup_needed").abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (setup.data === true) {
            setProfile(null);
            setSetupUser(session.user.id);
            return;
          }
        }
        setSetupUser(null);
        if (error) setProfileError({ userId: session.user.id, message: error.message });
        else if (!data) setProfileError({ userId: session.user.id, message: "Sign in again. If access is still unavailable, ask the owner to check your login." });
        else if (data.disabled) setProfileError({ userId: session.user.id, message: "This login has been disabled by the owner." });
        else {
          setProfileError(null);
          setProfile(data as Profile);
        }
      });
    return () => controller.abort();
  }, [session]);

  // Server policies enforce access on every request. Clear an already open
  // shop screen after a confirmed revocation, without discarding offline work
  // on a timeout or a lost connection.
  useEffect(() => {
    if (!session || session.user.id !== profile?.user_id || challenge || profileError) return;
    const controller = new AbortController();
    let running = false;
    async function recheck() {
      if (document.hidden || !navigator.onLine || running || controller.signal.aborted) return;
      running = true;
      try {
        const { data, error, status } = await supabaseBrowser().rpc("is_member").abortSignal(controller.signal);
        if (!controller.signal.aborted && ((!error && data === false) || status === 401)) {
          setProfile(null);
          setProfileError({ userId: session!.user.id, message: "Your session ended or access changed. Please sign in again." });
        }
      } catch {
        // Retry on the next connection or visibility change.
      } finally { running = false; }
    }
    const timer = window.setInterval(recheck, 60000);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("online", recheck);
    window.addEventListener("pageshow", recheck);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("online", recheck);
      window.removeEventListener("pageshow", recheck);
    };
  }, [session, profile, challenge, profileError]);

  const signOut = async () => {
    const { error } = await supabaseBrowser().auth.signOut();
    if (error) throw error;
  };

  if (session === undefined) return <FullScreen>Loading…</FullScreen>;
  if (!session) return <LoginForm />;
  if (challenge?.userId === session.user.id) return (
    <FullScreen>
      <div className="card w-full max-w-sm space-y-5 sm:p-6">
        <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-800"><Icon name="shield" size={28}/></div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">Verify your login</h1>
          <p className="text-sm leading-6 text-slate-600">Open your authenticator app and enter the current code for {SHOP_NAME}.</p>
        </div>
        <AuthenticatorCode key={challenge.id} factorId={challenge.id} />
        <details className="text-left text-sm text-slate-600">
          <summary className="cursor-pointer font-medium">Lost your authenticator?</summary>
          <p className="mt-2">Restore your saved setup key in your authenticator app. If you have no backup or signed-in device, ask the Supabase project administrator to verify your identity and reset your factor. A password reset alone will not remove it.</p>
        </details>
        <button className="min-h-12 w-full text-sm font-medium text-emerald-800" onClick={() => supabaseBrowser().auth.signOut({ scope: "local" })}>Back to login</button>
      </div>
    </FullScreen>
  );
  if (setupUser === session.user.id) return (
    <FullScreen>
      <div className="w-full max-w-3xl space-y-4">
        <div className="flex items-center justify-center gap-2 text-sm font-semibold text-emerald-800">
          <Icon name="shield"/> {SHOP_NAME}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Set up two-step login</h1>
        <p className="text-sm text-slate-600">Required for owner accounts</p>
        <AccountSecurity key={setupUser} enrollmentOnly />
        <button className="min-h-12 px-4 text-sm font-medium text-emerald-800" onClick={() => supabaseBrowser().auth.signOut({ scope:"local" })}>Back to login</button>
      </div>
    </FullScreen>
  );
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
          <button className="btn-primary w-full" onClick={() => supabaseBrowser().auth.signOut({ scope: "local" })}>Back to login</button>
        </div>
      </FullScreen>
    );
  }
  if (!profile || profile.user_id !== session.user.id) return <FullScreen>Loading…</FullScreen>;
  return <AuthContext.Provider key={profile.user_id} value={{ session, profile, signOut }}>{children}</AuthContext.Provider>;
}

function FullScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-50 px-3 py-6 text-center sm:p-6">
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
  const [forgot,setForgot]=useState(false);
  if(forgot)return <FullScreen><ForgotPassword email={email} back={()=>setForgot(false)}/></FullScreen>;

  // Log in only. Owners are set up in Supabase; staff logins are created by an owner in Manage Team.
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
      if (error?.code === "invalid_credentials" || error?.status === 429) recordFailure();
      if (error) setMsg(error.status === 429 ? "Too many login attempts. Wait a few minutes and try again."
        : error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
    } catch {
      setMsg("Could not log in. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50 px-5 py-8">
      <section className="w-full max-w-sm">
        <form onSubmit={submit} className="space-y-5">
          <div className="flex flex-col items-center gap-2 text-center">
            <Logo size={44} />
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{SHOP_NAME}</h1>
            <p className="text-sm text-slate-500">Log in to {APP_NAME}</p>
          </div>
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <label className="block text-sm font-medium text-slate-700">Email
              <input className="input mt-1.5" type="email" placeholder="you@example.com" autoComplete="username"
                value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            <label className="block text-sm font-medium text-slate-700">Password
              <div className="relative mt-1.5">
                <input className="input pr-16" type={showPw ? "text" : "password"} autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)} required />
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
            <button type="button" className="min-h-12 w-full text-sm font-semibold text-emerald-800 underline underline-offset-4"
              disabled={busy} onClick={()=>{setPassword("");setMsg(null);setShowPw(false);setForgot(true);}}>Forgot password?</button>
          </div>
          <p className="text-center text-sm text-slate-500">No login? Ask the shop owner to add you in Manage Team.</p>
        </form>
      </section>
    </div>
  );
}

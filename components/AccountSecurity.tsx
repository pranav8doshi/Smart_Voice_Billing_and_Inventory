"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime } from "@/lib/format";
import { AuthenticatorCode } from "./AuthenticatorCode";
import { clearFailures, recentFailures } from "@/lib/loginWarnings";

type Device = { browser: string | null; started: string; current_device: boolean };
type Setup = { id: string; qr: string; secret: string };

export function AccountSecurity() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [factor, setFactor] = useState<string | null>();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failures, setFailures] = useState<number[]>([]);
  const [backup,setBackup]=useState<{verified:string;tables:number;rows:number}|null>();

  useEffect(() => {
    let alive = true;
    const sb = supabaseBrowser();
    sb.rpc("backup_status").then(({data,error})=>{if(alive)setBackup(error?null:data);});
    async function load() {
      const [sessions, factors] = await Promise.all([sb.rpc("my_devices"), sb.auth.mfa.listFactors()]);
      if (sessions.error || factors.error) throw new Error();
      if (!alive) return;
      try { setFailures(recentFailures(localStorage)); } catch { /* Private browsing. */ }
      setDevices(sessions.data ?? []);
      setFactor(factors.data.totp[0]?.id ?? null);
      setFailed(false);
    }
    load().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [refresh]);

  function reload() {
    setRefresh(n => n + 1);
  }

  async function action(kind: "start" | "cancel" | "remove" | "logout") {
    if (busy) return;
    if (kind === "remove" && !confirm("Turn off two-step login for your account?")) return;
    if (kind === "logout" && !confirm("Sign out all other devices using your login?")) return;
    setBusy(true);
    setMessage("");
    try {
      const auth = supabaseBrowser().auth;
      if (kind === "start") {
        const factors = await auth.mfa.listFactors();
        if (factors.error) throw factors.error;
        if (factors.data.totp.length) {
          setMessage("Two-step login is already enabled.");
          reload();
          return;
        }
        const unfinished = factors.data.all.filter(f => f.factor_type === "totp" && f.status === "unverified");
        if (unfinished.length && !confirm("Restart unfinished authenticator setup? Earlier unverified QR codes will stop working.")) return;
        for (const pending of unfinished) {
          const result = await auth.mfa.unenroll({ factorId: pending.id });
          if (result.error) throw result.error;
        }
        const { data, error } = await auth.mfa.enroll({ factorType: "totp", issuer: "Vinod Auto Parts" });
        if (error) throw error;
        setSetup({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      } else if (kind === "logout") {
        const { error } = await auth.signOut({ scope: "others" });
        if (error) throw error;
        setMessage("Other devices signed out.");
        reload();
      } else {
        const factorId = kind === "cancel" ? setup?.id : factor;
        if (!factorId) return;
        const { error } = await auth.mfa.unenroll({ factorId });
        if (error) throw error;
        setSetup(null);
        if (kind === "remove") {
          const result = await auth.refreshSession();
          if (result.error) {
            setMessage("Two-step login was removed. Sign in again to refresh your session.");
          }
        }
        reload();
      }
    } catch {
      setMessage("Could not confirm the security change. Refresh and check your account before retrying.");
    } finally {
      setBusy(false);
    }
  }

  const others = devices.filter(d => !d.current_device);
  return <section className="card space-y-3 text-sm">
    <h2 className="text-base font-semibold">My account security</h2>
    {backup && backup.verified ? <p>Latest verified database backup · {dateTime(backup.verified)} · {backup.tables} tables · {backup.rows} rows</p>
      : backup===null && <p role="alert">Verified database backup unavailable. Check the backup job.</p>}
    {failures.length > 0 && <div role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
      Failed login attempts in this browser over the last 24 hours ({failures.length}{failures.length === 50 && "+"}).
      Last attempt {dateTime(new Date(failures[failures.length - 1]).toISOString())}.{" "}
      <button className="underline" onClick={() => { clearFailures(); setFailures([]); }}>Dismiss</button>
    </div>}
    {failed ? <p role="alert">Could not load security settings. <button className="underline" onClick={reload}>Retry</button></p>
      : factor === undefined ? <p>Checking login security…</p> : <>
        {setup ? <div className="max-w-sm space-y-2">
          <p>Scan this code with your authenticator app, then enter its six-digit code. Keep the setup key private and store a secure backup before verifying.</p>
          {/* Supabase returns the QR as a local SVG data URI. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} width={200} height={200} alt="Authenticator setup QR code" />
          <details><summary>Manual setup key</summary><code className="break-all">{setup.secret}</code></details>
          <AuthenticatorCode factorId={setup.id} onVerified={() => { setSetup(null); setMessage("Two-step login enabled."); reload(); }} />
          <button className="btn-secondary" disabled={busy} onClick={() => action("cancel")}>Cancel setup</button>
        </div> : <button className="btn-secondary" disabled={busy} onClick={() => action(factor ? "remove" : "start")}>
          {factor ? "Turn off two-step login" : "Set up two-step login"}
        </button>}
        <details>
          <summary className="cursor-pointer font-medium">My sessions ({devices.length})</summary>
          <ul className="divide-y divide-slate-100">
            {devices.map((d, i) => <li key={i} className="py-2">
              <b>{d.current_device ? "This session" : "Other session"}</b> · {dateTime(d.started)}
              <p className="break-words text-xs text-slate-600">{d.browser || "Unknown browser"}</p>
            </li>)}
          </ul>
        </details>
        {others.length > 0 && <div className="space-y-2">
          <p className="text-amber-800">Your account has {others.length} other session(s). Check the list for unfamiliar logins.</p>
          <button className="btn-secondary" disabled={busy} onClick={() => action("logout")}>Sign out other devices</button>
        </div>}
      </>}
    {message && <p role="status">{message}</p>}
  </section>;
}

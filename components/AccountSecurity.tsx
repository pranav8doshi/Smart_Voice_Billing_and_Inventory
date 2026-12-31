"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime } from "@/lib/format";
import { AuthenticatorSetup } from "./AuthenticatorSetup";
import { AuthenticatorCode } from "./AuthenticatorCode";
import { clearFailures, recentFailures } from "@/lib/loginWarnings";

type Device = { browser: string | null; started: string; current_device: boolean };
type Setup = { id: string; qr: string; secret: string; replaces?:string };

export function AccountSecurity({enrollmentOnly=false,staff=false}:{enrollmentOnly?:boolean;staff?:boolean}) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [factor, setFactor] = useState<string | null>();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing,setRemoving]=useState(false);
  const [checking,setChecking]=useState(false);
  const [multiple,setMultiple]=useState(false);
  const [failed, setFailed] = useState(false);
  const [failures, setFailures] = useState<number[]>([]);

  useEffect(() => {
    let alive = true;
    const sb = supabaseBrowser();
    async function load() {
      const [sessions, factors] = await Promise.all([sb.rpc("my_devices"), sb.auth.mfa.listFactors()]);
      if (sessions.error || factors.error) throw new Error();
      if (!alive) return;
      if(!staff && !enrollmentOnly) {
        try { setFailures(recentFailures(localStorage)); } catch { /* Private browsing. */ }
      }
      setDevices(sessions.data ?? []);
      setFactor(factors.data.totp[0]?.id ?? null);
      setMultiple(factors.data.totp.length>1);
      setFailed(false);
    }
    load().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [refresh,staff,enrollmentOnly]);

  function reload() {
    setRefresh(n => n + 1);
  }

  async function verified(enrolled:Setup){
    setBusy(true);
    setSetup(null);
    setFactor(enrolled.id);
    try{
      const sb=supabaseBrowser();
      const preference=await sb.rpc("set_mfa_preference",{allow_password_only:false});
      if(preference.error)throw preference.error;
      if(enrolled.replaces){
        const removal=await sb.auth.mfa.unenroll({factorId:enrolled.replaces});
        if(removal.error)throw removal.error;
      }
      setMessage(enrolled.replaces?"Authenticator replaced. Use the new code next time.":"Two-step login enabled.");
    }catch{
      setMessage(enrolled.replaces?"New code verified. The old authenticator may still work. Check your devices.":"Code verified. Refresh to check your security settings.");
    }finally{
      setBusy(false);
      if(enrollmentOnly)window.location.reload();
      else reload();
    }
  }

  async function turnOff(id:string){
    setBusy(true);
    setRemoving(false);
    const sb=supabaseBrowser();
    let removed=false;
    try{
      const list=await sb.auth.mfa.listFactors();
      if(list.error||list.data.totp.length!==1||list.data.totp[0].id!==id)throw new Error();
      const logout=await sb.auth.signOut({scope:"others"});
      if(logout.error)throw logout.error;
      const preference=await sb.rpc("set_mfa_preference",{allow_password_only:true});
      if(preference.error)throw preference.error;
      const removal=await sb.auth.mfa.unenroll({factorId:id});
      if(removal.error)throw removal.error;
      removed=true;
      setFactor(null);
      const refresh=await sb.auth.refreshSession();
      setMessage(refresh.error?"Two-step login is off. Sign in again.":"Two-step login is off. Other devices were signed out.");
    }catch{
      setMessage(removed?"Two-step login is off. Sign in again.":"Could not confirm removal. Check your security settings before retrying.");
    }finally{setBusy(false);reload();}
  }

  async function action(kind: "start" | "replace" | "cancel" | "logout") {
    if (busy) return;
    if (kind === "logout" && !confirm("Sign out all other devices using your login?")) return;
    setBusy(true);
    setMessage("");
    try {
      const auth = supabaseBrowser().auth;
      if (kind === "start" || kind==="replace") {
        const factors = await auth.mfa.listFactors();
        if (factors.error) throw factors.error;
        if(kind==="replace" && (!factor||factors.data.totp[0]?.id!==factor))throw new Error();
        if (kind==="start" && factors.data.totp.length) {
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
        const { data, error } = await auth.mfa.enroll({ factorType: "totp", issuer: "Vinod Auto Parts",
          friendlyName:"Authenticator "+new Date().toISOString() });
        if (error) throw error;
        setSetup({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret, replaces:kind==="replace"?factor??undefined:undefined });
      } else if (kind === "logout") {
        const { error } = await auth.signOut({ scope: "others" });
        if (error) throw error;
        setMessage("Other devices signed out.");
        reload();
      } else {
        const factorId = setup?.id;
        if (!factorId) return;
        const { error } = await auth.mfa.unenroll({ factorId });
        if (error) throw error;
        setSetup(null);
        reload();
      }
    } catch {
      setMessage("Could not confirm the security change. Refresh and check your account before retrying.");
    } finally {
      setBusy(false);
    }
  }

  const others = devices.filter(d => !d.current_device);
  return <section className="card @container min-w-0 space-y-4 text-left text-sm">
    {!enrollmentOnly && <h2 className="text-base font-semibold">My account security</h2>}
    {failures.length > 0 && <div role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
      Failed login attempts in this browser over the last 24 hours ({failures.length}{failures.length === 50 && "+"}).
      Last attempt {dateTime(new Date(failures[failures.length - 1]).toISOString())}.{" "}
      <button className="underline" onClick={() => { clearFailures(); setFailures([]); }}>Dismiss</button>
    </div>}
    {failed ? <p role="alert">Could not load security settings. <button className="underline" onClick={reload}>Retry</button></p>
      : factor === undefined ? <p>Checking login security…</p> : <>
        {setup ? <AuthenticatorSetup key={setup.id} setup={setup} busy={busy} onCancel={()=>action("cancel")}
          onVerified={()=>void verified(setup)}/>
        : factor ? <>
          <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">Two-step login is enabled.</p>
          {!enrollmentOnly && (multiple ? <p>Multiple authenticators are active. Ask the project administrator to check them before removing one.</p> : removing ? <>
            <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Enter your current code to turn off two-step login. Other devices will be signed out. Your password alone will allow access.</p>
            <AuthenticatorCode factorId={factor} disabled={busy} onChecking={setChecking} onVerified={()=>void turnOff(factor)}/>
            <button className="btn-secondary w-full" disabled={checking||busy} onClick={()=>setRemoving(false)}>Cancel</button>
          </> : <>
            <p>Changing phones? Verify the new authenticator before deleting the old entry.</p>
            <button className="btn-secondary w-full" disabled={busy} onClick={()=>action("replace")}>Replace authenticator</button>
            <button className="min-h-12 w-full font-semibold text-red-700" disabled={busy} onClick={()=>{setMessage("");setRemoving(true);}}>Turn off two-step login</button>
          </>)}
        </> :
          <div className="mx-auto max-w-md space-y-4">
            <p className="leading-6 text-slate-600">Have an authenticator app ready. You can scan a QR code with a second device or enter a setup key on this phone.</p>
            <button className="btn-primary w-full" disabled={busy} onClick={() => action("start")}>{busy?"Preparing setup…":"Set up two-step login"}</button>
          </div>}
        {!enrollmentOnly && <details>
          <summary className="cursor-pointer font-medium">My sessions ({devices.length})</summary>
          <ul className="divide-y divide-slate-100">
            {devices.map((d, i) => <li key={i} className="py-2">
              <b>{d.current_device ? "This session" : "Other session"}</b> · {dateTime(d.started)}
              <p className="break-words text-xs text-slate-600">{d.browser || "Unknown browser"}</p>
            </li>)}
          </ul>
        </details>}
        {others.length > 0 && <div className="space-y-2">
          <p className="text-amber-800">Your account has {others.length} other session(s). Check the list for unfamiliar logins.</p>
          <button className="btn-secondary" disabled={busy} onClick={() => action("logout")}>Sign out other devices</button>
        </div>}
      </>}
    {message && <p role="status">{message}</p>}
  </section>;
}

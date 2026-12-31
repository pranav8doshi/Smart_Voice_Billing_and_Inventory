"use client";
import { useId, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { recordFailure } from "@/lib/loginWarnings";

export function AuthenticatorCode({ factorId, onVerified, onChecking, disabled=false, client }: {
  client?:ReturnType<typeof supabaseBrowser>;
  factorId: string; onVerified?: () => void; onChecking?:(value:boolean)=>void; disabled?:boolean;
}) {
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <form className="space-y-3" onSubmit={async e => {
    e.preventDefault();
    if (disabled || busy || code.length !== 6) return;
    setBusy(true);
    onChecking?.(true);
    setMessage("");
    try {
      const { error } = await (client??supabaseBrowser()).auth.mfa.challengeAndVerify({ factorId, code });
      if (!onVerified && error && (error.status === 422 || error.status === 429 || error.code === "mfa_verification_failed")) recordFailure();
      if (error) setMessage(error.status === 429 ? "Too many attempts. Wait and retry." : "That code didn’t work. Wait for the next code and try again.");
      else onVerified?.();
    } catch {
      setMessage("Check your connection and try again.");
    } finally {
      setBusy(false);
      onChecking?.(false);
      setCode("");
      input.current?.focus();
    }
  }}>
    <label className="block text-left text-sm font-medium">Six-digit authenticator code
      <input ref={input} className="mt-2 block min-h-14 w-full rounded-xl border border-slate-300 bg-slate-50 pl-[0.35em] text-center font-mono text-2xl font-semibold tracking-[0.35em] text-slate-950 outline-none placeholder:text-slate-400 focus:border-emerald-700 focus:bg-white focus:ring-4 focus:ring-emerald-100 aria-invalid:border-red-600"
        inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" placeholder="000000"
        readOnly={busy||disabled} aria-invalid={!!message} aria-describedby={message?id:undefined}
        value={code} onChange={e => {setMessage("");setCode(e.target.value.replace(/\D/g, "").slice(0, 6));}} />
    </label>
    {message && <p id={id} role="alert" className="rounded-lg bg-red-50 p-3 text-left text-sm text-red-800">{message}</p>}
    <button className="btn-primary w-full" disabled={disabled || busy || code.length !== 6}>{busy ? "Checking…" : "Verify code"}</button>
  </form>;
}

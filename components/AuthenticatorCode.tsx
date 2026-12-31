"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { recordFailure } from "@/lib/loginWarnings";

export function AuthenticatorCode({ factorId, onVerified }: { factorId: string; onVerified?: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <form className="space-y-3" onSubmit={async e => {
    e.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabaseBrowser().auth.mfa.challengeAndVerify({ factorId, code });
      if (!onVerified && error && (error.status === 422 || error.status === 429 || error.code === "mfa_verification_failed")) recordFailure();
      if (error) setMessage(error.status === 429 ? "Too many attempts. Wait and retry." : "Verification failed. Try a fresh code.");
      else onVerified?.();
    } catch {
      setMessage("Check your connection and try again.");
    } finally {
      setBusy(false);
      setCode("");
    }
  }}>
    <label className="block text-sm">Six-digit authenticator code
      <input className="input mt-1" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}"
        value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
    </label>
    <button className="btn-primary w-full" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Verify code"}</button>
    {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
  </form>;
}

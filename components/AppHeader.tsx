"use client";
import { useState } from "react";
import { useAuth } from "./AuthProvider";

/** Top bar on every screen: who is logged in + Log out. */
export function AppHeader() {
  const { profile, session, signOut } = useAuth();
  const [busy, setBusy] = useState(false);

  async function logout() {
    if (!window.confirm("Log out of Shop Billing?")) return;
    setBusy(true);
    await signOut();
  }

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
      <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-2">
        <div className="min-w-0">
          <p className="font-bold text-emerald-800">Shop Billing</p>
          <p className="truncate text-xs text-slate-500">
            {profile.name}
            <span className={`ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${profile.role === "owner" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>
              {profile.role}
            </span>
            <span className="ml-1.5 hidden sm:inline">{session.user.email}</span>
          </p>
        </div>
        <button onClick={logout} disabled={busy}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-700 active:bg-slate-100 disabled:opacity-50">
          <span aria-hidden>⎋</span> {busy ? "Logging out…" : "Log out"}
        </button>
      </div>
    </header>
  );
}

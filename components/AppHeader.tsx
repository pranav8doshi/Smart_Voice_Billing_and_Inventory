"use client";
import Link from "next/link";
import { useState } from "react";
import { useAuth } from "./AuthProvider";
import { Icon } from "./Icon";
import { SecurityAlerts } from "./SecurityAlerts";
import { APP_NAME, APP_SHORT_NAME, SHOP_NAME } from "@/lib/config";

export function AppHeader() {
  const { profile, session, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  const initials = profile.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();

  async function logout() {
    if (!window.confirm(`Log out of ${APP_SHORT_NAME}?`)) return;
    setBusy(true);
    setLogoutError(false);
    try {
      await signOut();
    } catch {
      setLogoutError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="app-header sticky top-0 z-30 flex h-14 items-center bg-linear-to-r from-emerald-950 via-teal-950 to-slate-900 px-2 text-white shadow-sm print:hidden">
      <button type="button" popoverTarget="tablet-menu" aria-label="Open navigation"
        className="tablet-menu-trigger hidden size-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/10">
        <Icon name="menu" size={21} />
      </button>
      <Link href="/" className="flex min-w-0 items-center gap-2.5 px-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-400 text-emerald-950 ring-1 ring-inset ring-white/25">
          <Icon name="mic" size={20} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] leading-[18px] font-semibold tracking-tight">
            <span className="lg:hidden">{APP_SHORT_NAME}</span>
            <span className="hidden lg:inline">{APP_NAME}</span>
          </span>
          <span className="block truncate text-xs leading-4 text-emerald-100">{SHOP_NAME}</span>
        </span>
      </Link>
      {profile.role==="owner" && <SecurityAlerts key={profile.user_id}/>}
      <button type="button" popoverTarget="account-menu" aria-label="Open profile menu"
        className="ml-auto flex h-11 shrink-0 items-center gap-2 rounded-lg px-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-emerald-300">
        <span className="grid size-8 place-items-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-950">
          {initials || <Icon name="users" size={16} />}
        </span>
        <span className="hidden max-w-48 truncate text-sm font-medium md:block">{profile.name}</span>
        <Icon name="chevronDown" size={16} className="account-chevron text-emerald-200 motion-safe:transition-transform" />
      </button>
      <div id="account-menu" popover="auto" aria-label="Account" role="region"
        className="fixed inset-auto top-14 right-2 m-0 mt-1 max-h-[calc(100dvh-4rem)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl">
        <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-4">
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-900">
            {initials || <Icon name="users" size={18} />}
          </span>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm font-semibold">{profile.name}</strong>
              <span className={profile.role === "owner" ? "badge-success" : "badge-neutral"}>{profile.role}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">{session.user.email}</p>
          </div>
        </div>
        <div className="p-2">
          {profile.role === "owner" && (
            <Link href="/settings" onClick={e => e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
              className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-slate-100">
              <Icon name="users" size={18} /> Manage Team
            </Link>
          )}
          <Link href="/security" onClick={e => e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
              className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-slate-100">
            <Icon name="shield" size={18} /> Security
          </Link>
          {logoutError && <p role="alert" className="px-3 py-2 text-sm text-red-800">
            Logout could not be confirmed. Keep this device secure, reconnect and retry.
          </p>}
          <button type="button" onClick={logout} disabled={busy}
            className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
            <Icon name="logout" size={18} />
            {busy ? "Logging out…" : "Log out"}
          </button>
        </div>
      </div>
    </header>
  );
}

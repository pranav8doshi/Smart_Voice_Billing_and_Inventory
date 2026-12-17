"use client";
import Link from "next/link";
import { useState } from "react";
import { useAuth } from "./AuthProvider";
import { Icon, Logo } from "./Icon";
import { APP_NAME, APP_SHORT_NAME, SHOP_NAME } from "@/lib/config";

/** Top bar on every screen: app brand, shop, who is logged in, Log out. */
export function AppHeader() {
  const { profile, session, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const initials = profile.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "U";

  async function logout() {
    if (!window.confirm(`Log out of ${APP_SHORT_NAME}?`)) return;
    setBusy(true);
    await signOut();
  }

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white/90 backdrop-blur print:hidden">
      <div className="mx-auto flex h-full max-w-xl items-center justify-between gap-3 px-4 md:max-w-none lg:px-5">
        <button type="button" popoverTarget="tablet-menu" aria-label="Open menu"
          className="tablet-menu-trigger hidden size-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-emerald-800">
          <Icon name="menu" size={22} />
        </button>
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5">
          <Logo size={32} />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[15px] font-semibold tracking-tight text-slate-900">
              <span className="lg:hidden">{APP_SHORT_NAME}</span>
              <span className="hidden lg:inline">{APP_NAME}</span>
            </span>
            <span className="block truncate text-xs text-slate-500">{SHOP_NAME}</span>
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <div className="hidden min-w-0 items-center gap-2.5 sm:flex">
            <span className="max-w-48 truncate text-right leading-tight">
              <span className="block truncate text-sm font-medium text-slate-800">{profile.name}</span>
              <span className="block truncate text-xs text-slate-500">{session.user.email}</span>
            </span>
          </div>
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700 ring-1 ring-slate-200"
            title={`${profile.name} · ${profile.role}`}>
            {initials}
          </span>
          <span className={profile.role === "owner" ? "badge-success" : "badge-neutral"}>{profile.role}</span>
          <button onClick={logout} disabled={busy} title="Log out"
            className="ml-1 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50">
            <Icon name="logout" size={16} />
            <span className="hidden sm:inline">{busy ? "Logging out…" : "Log out"}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

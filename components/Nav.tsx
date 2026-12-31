"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { Icon, type IconName } from "./Icon";

type NavLink = { href: string; label: string; short?: string; icon: IconName; owner: boolean };

const LINKS: NavLink[] = [
  { href: "/", label: "New Bill", icon: "mic", owner: false },
  { href: "/bills", label: "Past Bills", icon: "receipt", owner: false },
  { href: "/customers", label: "Customers", icon: "users", owner: false },
  { href: "/inventory", label: "Stock", icon: "box", owner: false },
  { href: "/suppliers", label: "Suppliers", icon: "inbox", owner: true },
  { href: "/inventory/purchases", label: "Supplier Bills", icon: "receipt", owner: true },
  { href: "/dashboard", label: "Dashboard", icon: "chart", owner: true },
  { href: "/security", label: "Security", icon: "shield", owner: false },
];

function isActive(path: string, href: string) {
  if (path === "/bill/new" || path.startsWith("/review/")) return href === "/";
  if (path === "/inventory/purchase" || path === "/inventory/purchases") return href === "/inventory/purchases";
  return path === href || (href !== "/" && path.startsWith(href + "/"));
}

function SidebarLinks() {
  const { profile } = useAuth();
  const path = usePathname();
  const links = LINKS.filter(l => !l.owner || profile.role === "owner");

  const sideLink = (l: NavLink) => {
    const on = isActive(path, l.href);
    return (
      <li key={l.href}>
        <Link href={l.href} aria-current={on ? "page" : undefined}
          onClick={e => e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
          className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${on ? "bg-emerald-50 font-semibold text-emerald-800" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
          <Icon name={l.icon} size={18} className={on ? "text-emerald-700" : "text-slate-400 group-hover:text-slate-600"} />
          {l.label}
        </Link>
      </li>
    );
  };

  return (
    <>
      <p className="section-title px-3 pb-2">Menu</p>
      <ul className="space-y-0.5">{links.map(sideLink)}</ul>
    </>
  );
}

export function Nav() {
  const { profile } = useAuth();
  const path = usePathname();
  const links = LINKS.filter(l => l.href !== "/security" && l.href !== "/inventory/purchases" && (!l.owner || profile.role === "owner"));

  return (
    <>
      <nav id="tablet-menu" popover="auto" aria-label="Tablet navigation"
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 overflow-y-auto overscroll-contain bg-white p-3 shadow-xl backdrop:bg-slate-900/35 print:hidden">
        <div className="mb-2 flex items-center justify-between px-3">
          <strong>Navigation</strong>
          <button type="button" popoverTarget="tablet-menu" popoverTargetAction="hide"
            className="min-h-11 px-2 text-sm font-semibold text-emerald-800">Close</button>
        </div>
        <SidebarLinks />
      </nav>
      <aside className="desktop-sidebar fixed top-14 bottom-0 left-0 z-20 hidden w-60 flex-col overflow-y-auto border-r border-slate-200 bg-white px-3 py-4 print:hidden lg:flex">
        <SidebarLinks />
      </aside>

      {/* Phone: bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur print:hidden md:hidden">
        <ul className="mx-auto flex max-w-xl">
          {links.map((l) => {
            const on = isActive(path, l.href) || (l.href === "/suppliers" && isActive(path, "/inventory/purchases"));
            return (
              <li key={l.href} className="min-w-0 flex-1">
                <Link href={l.href} aria-current={on ? "page" : undefined}
                  className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-[10px] min-[370px]:text-[11px] ${on ? "font-semibold text-emerald-700" : "text-slate-500"}`}>
                  {on && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-emerald-600" />}
                  <Icon name={l.icon} size={22} />
                  {l.short ?? l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

export function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  if (profile.role !== "owner") return <p className="p-6 text-center text-slate-500">Owner only.</p>;
  return <>{children}</>;
}

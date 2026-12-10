"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";

const LINKS = [
  { href: "/", label: "Bill", icon: "🎙️", owner: false },
  { href: "/bills", label: "Bills", icon: "🧾", owner: false },
  { href: "/inventory", label: "Stock", icon: "📦", owner: false },
  { href: "/dashboard", label: "Dashboard", icon: "📊", owner: true },
  { href: "/settings", label: "Settings", icon: "⚙️", owner: true },
];

export function Nav() {
  const { profile } = useAuth();
  const path = usePathname();
  const links = LINKS.filter((l) => !l.owner || profile.role === "owner");
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] print:hidden">
      <ul className="mx-auto flex max-w-xl">
        {links.map((l) => {
          const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
          return (
            <li key={l.href} className="flex-1">
              <Link href={l.href}
                className={`flex min-h-14 flex-col items-center justify-center text-xs ${active ? "font-semibold text-emerald-700" : "text-slate-500"}`}>
                <span className="text-lg" aria-hidden>{l.icon}</span>
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  if (profile.role !== "owner") return <p className="p-6 text-center text-slate-500">Owner only.</p>;
  return <>{children}</>;
}

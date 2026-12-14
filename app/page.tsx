"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Recorder } from "@/components/Recorder";
import { useAuth } from "@/components/AuthProvider";
import { Icon } from "@/components/Icon";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime } from "@/lib/format";

type PendingSession = { id: string; status: string; created_at: string };

export default function HomePage() {
  const { profile } = useAuth();
  const router = useRouter();
  const [pending, setPending] = useState<PendingSession[]>([]);

  useEffect(() => {
    supabaseBrowser()
      .from("recording_sessions")
      .select("id, status, created_at")
      .in("status", ["review", "failed", "uploaded", "processing"])
      .eq("staff_id", profile.user_id)
      .order("created_at", { ascending: false })
      .limit(5)
      .then(({ data }) => setPending(data ?? []));
  }, [profile.user_id]);

  // Laptop: F2 opens a keyboard bill straight away.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") { e.preventDefault(); router.push("/bill/new"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="px-4 lg:px-6">
      <div className="pt-6 pb-4">
        <p className="text-sm text-slate-500">{greeting}, {profile.name.split(" ")[0]}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">New Bill</h1>
      </div>

      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:gap-6 lg:space-y-0">
        <section className="card !p-5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Icon name="mic" size={18} /></span>
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">Voice bill</h2>
              <p className="text-sm text-slate-500">Record the customer — parts are found for you</p>
            </div>
          </div>
          <Recorder />
        </section>

        <section className="card flex flex-col !p-5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-700"><Icon name="keyboard" size={18} /></span>
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">Bill without recording</h2>
              <p className="text-sm text-slate-500">Search parts and type quantities</p>
            </div>
          </div>
          <ol className="my-5 hidden space-y-2 text-sm text-slate-600 lg:block">
            <li className="flex gap-2"><span className="badge-neutral !normal-case">1</span>Type a part number or name, press Enter</li>
            <li className="flex gap-2"><span className="badge-neutral !normal-case">2</span>Enter the quantity, Enter again for the next part</li>
            <li className="flex gap-2"><span className="badge-neutral !normal-case">3</span>Press F10 to save and print</li>
          </ol>
          <Link href="/bill/new" className="btn-secondary mt-4 w-full lg:mt-auto lg:border-emerald-700 lg:bg-emerald-700 lg:text-white lg:hover:bg-emerald-800">
            <Icon name="keyboard" size={18} /> Start keyboard bill <kbd className="kbd ml-1 hidden !border-white/30 !bg-white/10 !text-white lg:inline">F2</kbd>
          </Link>
        </section>
      </div>

      {pending.length > 0 && (
        <section className="mt-6">
          <h2 className="section-title mb-2">Waiting for review</h2>
          <ul className="space-y-2 lg:grid lg:grid-cols-2 lg:gap-2 lg:space-y-0">
            {pending.map((s) => (
              <li key={s.id}>
                <Link href={`/review/${s.id}`} className="card flex items-center justify-between !py-3 hover:border-slate-300">
                  <span className="text-[15px] text-slate-800">{dateTime(s.created_at)}</span>
                  <span className={s.status === "failed" ? "badge-danger" : "badge-warning"}>{s.status === "failed" ? "Failed" : "Review"} →</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-8 text-center text-xs text-slate-400">
        Conversations are recorded only to prepare the bill and are deleted automatically.
      </p>
    </div>
  );
}

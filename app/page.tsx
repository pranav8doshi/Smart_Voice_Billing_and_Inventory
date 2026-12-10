"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Recorder } from "@/components/Recorder";
import { useAuth } from "@/components/AuthProvider";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime } from "@/lib/format";

type PendingSession = { id: string; status: string; created_at: string };

export default function HomePage() {
  const { profile } = useAuth();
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

  return (
    <div className="px-4">
      <h1 className="pt-5 text-xl font-bold">New bill</h1>

      <Recorder />

      <Link href="/bill/new" className="btn-secondary w-full">⌨️ Bill without recording</Link>

      {pending.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-slate-600">Waiting for review</h2>
          <ul className="space-y-2">
            {pending.map((s) => (
              <li key={s.id}>
                <Link href={`/review/${s.id}`} className="card flex items-center justify-between">
                  <span>{dateTime(s.created_at)}</span>
                  <span className={`text-sm ${s.status === "failed" ? "text-red-600" : "text-amber-700"}`}>
                    {s.status} →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-8 text-center text-xs text-slate-400">
        Conversations are recorded to prepare the bill and deleted automatically.
      </p>
    </div>
  );
}

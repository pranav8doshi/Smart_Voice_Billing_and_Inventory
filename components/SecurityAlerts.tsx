"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime } from "@/lib/format";

type Entry = { occurred: string; member_name: string; event: string };

export function SecurityAlerts({ history=false }: { history?: boolean }) {
  const [events,setEvents]=useState<Entry[]|null>(null);
  const [warning,setWarning]=useState("");
  const [recent,setRecent]=useState(false);
  const [snapshot,setSnapshot]=useState<{verified:string;tables:number;rows:number}|null>(null);
  useEffect(()=>{
    let stopped=false, running=false;
    async function check(){
      if (running || document.hidden) return;
      if(!navigator.onLine){setWarning("Offline · security status unavailable");return;}
      running=true;
      try {
        const db=supabaseBrowser();
        const [feed,backup]=await Promise.all([db.rpc("security_feed"),db.rpc("backup_status")]);
        if(stopped)return;
        if(feed.error || backup.error) throw new Error();
        setEvents(feed.data ?? []);
        setSnapshot(backup.data);
        setRecent((feed.data ?? []).some((e:Entry)=>Date.parse(e.occurred)>Date.now()-86400000));
        const verified=Date.parse(backup.data?.verified);
        setWarning(!Number.isFinite(verified)||Date.now()-verified>30*3600000 ? "Backup overdue" : "");
      } catch {
        if(!stopped)setWarning("Security check unavailable");
      } finally { running=false; }
    }
    void check();
    const timer=setInterval(check,120000);
    document.addEventListener("visibilitychange",check);
    window.addEventListener("online",check);
    return ()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",check);window.removeEventListener("online",check);};
  },[]);
  if(!history) {
    return warning||recent ? <Link href="/security#security-events" role="status"
      className="ml-auto inline-flex min-h-12 items-center rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-950">{warning||"Security alert"}</Link> : null;
  }
  return <section id="security-events" className="card scroll-mt-20 space-y-2 text-sm">
    <h2 className="font-semibold text-base">Database backups</h2>
    {snapshot?.verified && <p>Last verified {dateTime(snapshot.verified)} · {snapshot.tables} tables · {snapshot.rows} rows</p>}
    <p className="text-slate-600">Daily backup at 2 am IST. A separate restore test runs at 2:30 am IST.</p>
    {warning && <p role="alert">{warning}</p>}
    <h2 className="border-t border-slate-200 pt-3 font-semibold text-base">Account activity</h2>
    {!events && !warning && <p>Checking security…</p>}
    {events?.length===0 && !warning && <p>No recent account changes.</p>}
    {events?.map((e,i)=><p key={i}>{dateTime(e.occurred)} · {e.member_name} · {e.event}</p>)}
    <p className="text-xs">Password check limits count successful confirmations too. Review any changes you do not recognize.</p>
  </section>;
}

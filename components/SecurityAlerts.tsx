"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { dateTime } from "@/lib/format";

type Entry = { occurred: string; member_name: string; event: string };

export function SecurityAlerts({ history=false }: { history?: boolean }) {
  const [events,setEvents]=useState<Entry[]>([]);
  const [warning,setWarning]=useState("");
  const [recent,setRecent]=useState(false);
  useEffect(()=>{
    let stopped=false, running=false;
    async function check(){
      if (running || document.hidden || !navigator.onLine) return;
      running=true;
      try {
        const db=supabaseBrowser();
        const [feed,backup]=await Promise.all([db.rpc("security_feed"),db.rpc("backup_status")]);
        if(stopped)return;
        if(feed.error || backup.error) throw new Error();
        setEvents(feed.data ?? []);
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
    return ()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[]);
  if(!history) {
    return warning||recent ? <Link href="/settings#security-events" role="status"
      className="ml-auto rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-950">{warning||"Security alert"}</Link> : null;
  }
  return <section id="security-events" className="card scroll-mt-20 space-y-2 text-sm">
    <h2 className="font-semibold">Account activity</h2>
    {warning && <p role="alert">{warning}</p>}
    {!events.length && !warning && <p>No recent account changes.</p>}
    {events.map((e,i)=><p key={i}>{dateTime(e.occurred)} · {e.member_name} · {e.event}</p>)}
    <p className="text-xs">Password check limits count successful confirmations too. Review any changes you do not recognize.</p>
  </section>;
}

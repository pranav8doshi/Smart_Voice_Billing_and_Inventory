"use client";
import { BillDocument } from "@/components/bill/BillDocument";
import type { Bill } from "@/lib/billLayout";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { loadBill } from "@/lib/loadBill";
import { useAuth } from "@/components/AuthProvider";
import { EditBill } from "@/components/bill/EditBill";
import { BillReport } from "@/components/ShopReports";

export default function BillPage() {
  return <Suspense fallback={<p className="p-6 text-center">Loading…</p>}><BillDetail /></Suspense>;
}

function BillDetail() {
  const { id } = useParams<{ id: string }>();
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const owner = useAuth().profile.role === "owner";
  const params = useSearchParams();
  const editing = params.get("edit") === "1";
  function setEditing(enabled: boolean) {
    const url = new URL(window.location.href);
    if (enabled) url.searchParams.set("edit", "1");
    else url.searchParams.delete("edit");
    window.history.replaceState(null, "", url);
  }
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    loadBill(id, controller.signal).then(data => {
      if (!controller.signal.aborted) {
        setFailed(false);
        setBill(data);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, reload]);

  if (failed) return <p role="alert" className="p-6 text-center">Could not load the bill. Please try again.</p>;

  if (bill === undefined) return <p className="p-6 text-center">Loading…</p>;
  if (!bill) return <p className="p-6 text-center">Bill not found.</p>;

  if (owner && editing && bill.revision != null) return <EditBill key={bill.id} bill={bill} cancel={() => setEditing(false)}
    saved={() => { setEditing(false); setBill(undefined); setReload(n => n + 1); }} />;

  return <>
    {owner && bill.revision != null && <div className="mx-auto max-w-[210mm] px-2 pt-3 print:hidden">
      <button className="btn-secondary w-full" onClick={() => setEditing(true)}>Edit bill</button>
      <BillReport key={bill.id+"-"+bill.revision} id={bill.id} total={bill.total}/>
    </div>}
    <BillDocument key={bill.id + "-" + bill.revision} bill={bill} />
  </>;
}

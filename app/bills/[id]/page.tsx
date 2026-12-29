"use client";
import { BillDocument } from "@/components/bill/BillDocument";
import type { Bill } from "@/lib/billLayout";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { loadBill } from "@/lib/loadBill";
import { useAuth } from "@/components/AuthProvider";
import { EditBill } from "@/components/bill/EditBill";

export default function BillPage() {
  const { id } = useParams<{ id: string }>();
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const owner = useAuth().profile.role === "owner";
  const [editing, setEditing] = useState(false);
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

  if (owner && editing) return <EditBill key={bill.id} bill={bill} cancel={() => setEditing(false)}
    saved={() => { setEditing(false); setBill(undefined); setReload(n => n + 1); }} />;

  return <>
    {owner && bill.revision != null && <div className="mx-auto max-w-[210mm] px-2 pt-3 print:hidden">
      <button className="btn-secondary w-full" onClick={() => setEditing(true)}>Edit bill</button>
    </div>}
    <BillDocument key={bill.id + "-" + bill.revision} bill={bill} />
  </>;
}

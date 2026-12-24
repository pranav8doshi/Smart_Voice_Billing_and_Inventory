"use client";
import { BillDocument } from "@/components/bill/BillDocument";
import type { Bill } from "@/lib/billLayout";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { loadBill } from "@/lib/loadBill";

export default function BillPage() {
  const { id } = useParams<{ id: string }>();
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    loadBill(id, controller.signal).then(data => {
      if (!controller.signal.aborted) {
        setFailed(false);
        setBill(data);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id]);

  if (failed) return <p role="alert" className="p-6 text-center">Could not load the bill. Please try again.</p>;

  if (bill === undefined) return <p className="p-6 text-center">Loading…</p>;
  if (!bill) return <p className="p-6 text-center">Bill not found.</p>;

  return <BillDocument key={bill.id} bill={bill} />;
}

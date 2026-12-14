"use client";
import { useRouter } from "next/navigation";
import { BillEditor } from "@/components/BillEditor";

export default function ManualBillPage() {
  // Next.js keeps visited pages alive (Cache Components / <Activity>), which would show the previous bill's data.
  // bfcacheId changes on every fresh visit (link / button), so each new bill starts blank;
  // browser Back/Forward still restores what was typed.
  const { bfcacheId } = useRouter();
  return <BillEditor key={bfcacheId} />;
}

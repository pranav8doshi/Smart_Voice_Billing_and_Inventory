"use client";
import { useParams, useRouter } from "next/navigation";
import { BillEditor } from "@/components/BillEditor";

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  // Fresh state on every visit (see app/bill/new/page.tsx); Back/Forward still restores.
  const { bfcacheId } = useRouter();
  return <BillEditor key={`${id}:${bfcacheId}`} sessionId={id} />;
}

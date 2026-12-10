"use client";
import { useParams } from "next/navigation";
import { BillEditor } from "@/components/BillEditor";

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  return <BillEditor key={id} sessionId={id} />;
}

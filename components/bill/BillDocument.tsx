"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { billLayout, HEIGHT, WIDTH, type Bill, type Sheet } from "@/lib/billLayout";

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function layoutSavedBill(bill: Bill) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  return billLayout(bill, (text, size, bold) => {
    ctx.font = (bold ? "bold " : "") + size + "px Arial, sans-serif";
    return ctx.measureText(text).width;
  });
}

export function BillSheets({ sheets, number }: { sheets: Sheet[]; number: number }) {
  return (
    <>
      {sheets.map((sheet, i) => (
        <article key={i} aria-label={`Bill ${number}, page ${i + 1}`} className="bill-sheet mb-4 bg-white p-[4%] shadow-sm print:mb-0 print:p-0 print:shadow-none">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block w-full" fontFamily="Arial, sans-serif" fill="#172438">
            {sheet.boxes.map(({ x, y, w, h, fill }, j) =>
              <rect key={j} x={x} y={y} width={w} height={h} fill={fill} />)}
            {sheet.labels.map(({ text, x, y, size, bold, width }, j) =>
              <text key={j} x={x} y={y} fontSize={size} fontWeight={bold ? 700 : 400}
                xmlSpace="preserve" textLength={width} lengthAdjust="spacingAndGlyphs">{text}</text>)}
          </svg>
        </article>
      ))}
    </>
  );
}

export async function shareBill(file: File, number: number) {
  const files = [file];
  if (!navigator.share || !navigator.canShare?.({ files })) {
    download(file);
    return "This browser can?t share files directly. Attach the downloaded PDF in WhatsApp or another app.";
  }
  try {
    await navigator.share({ files, title: "Bill " + number });
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  }
  return "";
}

// The saved bill is loaded on the client and keyed by its id.
export function BillDocument({ bill }: { bill: Bill }) {
  const number = bill.bill_no ?? bill.id;
  const [sheets] = useState(() => layoutSavedBill(bill));
  const [file, setFile] = useState<File>();
  const [message, setMessage] = useState("");

  // Prepare before the tap so the native share sheet retains user activation.
  useEffect(() => {
    let active = true;
    import("@/lib/billPdf").then(({ billPdf }) => billPdf(sheets, number))
      .then(pdf => { if (active) setFile(pdf); })
      .catch(() => { if (active) setMessage("PDF unavailable. Use Print and choose Save as PDF."); });
    return () => { active = false; };
  }, [number, sheets]);

  async function share() {
    if (!file) return;
    try {
      setMessage(await shareBill(file, number));
    } catch {
      setMessage("Sharing failed. Download the PDF and attach it in your app.");
    }
  }

  return (
    <div className="mx-auto max-w-[210mm] px-2 py-3 print:max-w-none print:p-0">
      <div className="mb-3 grid grid-cols-[1.3fr_1fr_1fr] gap-2 print:hidden">
        <button className="btn-primary gap-1 px-1 text-sm" disabled={!file} onClick={() => file && download(file)}>
          <Icon name="download" size={17} /> Download PDF
        </button>
        <button className="btn-secondary gap-1 px-1 text-sm" disabled={!file} onClick={share}>
          <Icon name="share" size={17} /> Share
        </button>
        <button className="btn-secondary gap-1 px-1 text-sm" onClick={() => window.print()}>
          <Icon name="printer" size={17} /> Print
        </button>
      </div>
      {message && <p className="mb-3 text-sm print:hidden" role="status">{message}</p>}
      <BillSheets sheets={sheets} number={number} />
      <Link href="/" className="btn-secondary w-full print:hidden">Next customer</Link>
    </div>
  );
}

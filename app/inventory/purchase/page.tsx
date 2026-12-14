"use client";
import { Icon } from "@/components/Icon";
import Link from "next/link";
import { useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { PurchaseEditor, type ScanResult } from "@/components/PurchaseEditor";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";
import { prepareBillFile } from "@/lib/image";
import { rupees } from "@/lib/format";
import { SUPPLIER_BILL_MAX_FILES, SUPPLIER_BILLS_BUCKET } from "@/lib/config";

type Step =
  | { kind: "choose" }
  | { kind: "reading"; text: string }
  | { kind: "review"; scan: ScanResult | null }
  | { kind: "done"; id: number; items: number; units: number; total: number };

export default function SupplierBillPage() {
  return (
    <OwnerOnly>
      <SupplierBill />
    </OwnerOnly>
  );
}

function SupplierBill() {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);

  function addFiles(list: FileList | null) {
    if (!list) return;
    setErr(null);
    const next = [...files, ...Array.from(list)];
    const pdfs = next.filter((f) => f.type === "application/pdf");
    if (pdfs.length > 0 && next.length > 1) return setErr("Use either one PDF, or up to 6 photos — not both.");
    if (next.length > SUPPLIER_BILL_MAX_FILES) return setErr(`Up to ${SUPPLIER_BILL_MAX_FILES} photos per bill.`);
    setFiles(next);
  }

  async function readBill() {
    setErr(null);
    try {
      setStep({ kind: "reading", text: "Preparing photos…" });
      const prepared = await Promise.all(files.map(prepareBillFile));

      setStep({ kind: "reading", text: "Uploading…" });
      const res = await apiFetch("/api/purchases/upload", {
        method: "POST", body: JSON.stringify({ files: prepared.map((p) => ({ mime: p.mime })) }),
      });
      const up = await res.json();
      if (!res.ok) throw new Error(up.error ?? "Upload failed");
      const sb = supabaseBrowser();
      await Promise.all(up.uploads.map(async (u: { path: string; token: string; mime: string }, i: number) => {
        const { error } = await sb.storage.from(SUPPLIER_BILLS_BUCKET).uploadToSignedUrl(u.path, u.token, prepared[i].blob, { contentType: u.mime });
        if (error) throw new Error(`Upload failed: ${error.message}`);
      }));

      setStep({ kind: "reading", text: "Reading the bill… (10–30 s)" });
      const scanRes = await apiFetch("/api/purchases/scan", {
        method: "POST", body: JSON.stringify({ files: up.uploads.map((u: { path: string; mime: string }) => ({ path: u.path, mime: u.mime })) }),
      });
      const scan = await scanRes.json();
      if (!scanRes.ok) throw new Error(scan.error ?? "Could not read the bill");
      setStep({ kind: "review", scan });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong");
      setStep({ kind: "choose" });
    }
  }

  if (step.kind === "review") {
    return (
      <div>
        <h1 className="page-title">{step.scan ? "Check the bill" : "Type in supplier bill"}</h1>
        {step.scan && (
          <p className="px-4 pb-2 text-xs text-slate-500">
            Tick the lines to add. Green = matched by part number or learned. Amber = please check.
          </p>
        )}
        <PurchaseEditor scan={step.scan} onCancel={() => { setFiles([]); setStep({ kind: "choose" }); }}
          onSaved={(s) => { setFiles([]); setStep({ kind: "done", ...s }); }} />
      </div>
    );
  }

  if (step.kind === "done") {
    return (
      <div className="space-y-4 px-4 pt-8 text-center">
        <p className="text-5xl">✅</p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Stock added</h1>
        <p className="text-slate-600">{step.items} item(s), {step.units} pcs · {rupees(step.total)}</p>
        <button className="btn-primary w-full" onClick={() => setStep({ kind: "choose" })}>Add another supplier bill</button>
        <Link href="/inventory/purchases" className="btn-secondary w-full">See supplier bills</Link>
        <Link href="/inventory" className="block text-sm text-slate-500 underline">Back to stock</Link>
      </div>
    );
  }

  const reading = step.kind === "reading";
  return (
    <div className="space-y-4 px-4">
      <div className="flex items-center justify-between pt-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Stock in from supplier bill</h1>
        <Link href="/inventory/purchases" className="text-sm text-slate-500 underline">History</Link>
      </div>

      <section className="card space-y-3">
        <h2 className="font-semibold"><Icon name="camera" size={18} className="inline text-emerald-700" /> Photo or PDF of the bill</h2>
        <p className="text-sm text-slate-600">
          Take a clear photo of each page (flat, good light), or pick the PDF from WhatsApp/email. Handwritten bills work too.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className="btn-secondary cursor-pointer">
            <Icon name="camera" size={18} /> Take photo
            <input type="file" accept="image/*" capture="environment" className="hidden" disabled={reading}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="btn-secondary cursor-pointer">
            <Icon name="paperclip" size={18} /> Choose file
            <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple className="hidden" disabled={reading}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
        {files.length > 0 && (
          <ul className="space-y-1 text-sm">
            {files.map((f, i) => (
              <li key={i} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                <span className="truncate">{f.name}</span>
                <button className="text-xs text-red-600" disabled={reading} onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <button className="btn-primary w-full" disabled={files.length === 0 || reading} onClick={readBill}>
          {reading ? step.text : `Read bill${files.length > 1 ? ` (${files.length} pages)` : ""}`}
        </button>
        {err && <p className="text-sm text-red-700">{err}</p>}
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold"><Icon name="keyboard" size={18} className="inline text-sky-700" /> Type it in</h2>
        <p className="text-sm text-slate-600">No photo, or AI couldn&apos;t read it? Search each part and enter the quantity.</p>
        <button className="btn-secondary w-full" disabled={reading} onClick={() => setStep({ kind: "review", scan: null })}>Enter manually</button>
      </section>
    </div>
  );
}

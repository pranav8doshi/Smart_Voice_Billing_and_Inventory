"use client";
import { Icon } from "@/components/Icon";
import Link from "next/link";
import { useEffect, useState } from "react";
import { OwnerOnly } from "@/components/Nav";
import { PurchaseEditor, type ScanResult } from "@/components/PurchaseEditor";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";
import { prepareBillFile } from "@/lib/image";
import { billUploadLimit, matchesContainer } from "@/lib/uploadChecks";
import { rupees } from "@/lib/format";
import { SUPPLIER_BILL_MAX_FILES, SUPPLIER_BILLS_BUCKET } from "@/lib/config";

type Step =
  | { kind: "choose" }
  | { kind: "reading"; text: string }
  | { kind: "unreadable"; paths: string[]; photos: Blob[] }
  | { kind: "review"; scan: ScanResult | null; previews: string[] }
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

  useEffect(() => {
    if (step.kind === "review") {
      return () => step.previews.forEach(url => URL.revokeObjectURL(url));
    }
  }, [step]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    setErr(null);
    const next = [...files, ...Array.from(list)];
    const pdfs = next.filter((f) => f.type === "application/pdf");
    if (pdfs.length > 0 && next.length > 1) return setErr("Use either one PDF, or up to 6 photos — not both.");
    if (next.length > SUPPLIER_BILL_MAX_FILES) return setErr(`Up to ${SUPPLIER_BILL_MAX_FILES} photos per bill.`);
    setStep({ kind: "choose" });
    setFiles(next);
  }

  async function readBill() {
    setErr(null);
    try {
      setStep({ kind: "reading", text: "Preparing files…" });
      const prepared = await Promise.all(files.map(prepareBillFile));
      for (const { blob, mime } of prepared) {
        if (blob.size > billUploadLimit(mime)) throw new Error("Use a PDF up to 20 MB or photos up to 6 MB each after resizing.");
        if (!matchesContainer(new Uint8Array(await blob.slice(0, 12).arrayBuffer()), mime)) {
          throw new Error("The file does not match its format. Choose a valid photo or PDF.");
        }
      }

      setStep({ kind: "reading", text: "Uploading…" });
      const res = await apiFetch("/api/purchases/upload", {
        method: "POST", body: JSON.stringify({ files: prepared.map((p) => ({ mime: p.mime })) }),
      });
      const up = await res.json();
      if (!res.ok) throw new Error(up.error ?? "Upload failed");
      if (up.uploads?.length !== prepared.length) throw new Error("Some pages could not be uploaded. Please retry.");
      const sb = supabaseBrowser();
      await Promise.all(up.uploads.map(async (u: { path: string; token: string; mime: string }, i: number) => {
        const { error } = await sb.storage.from(SUPPLIER_BILLS_BUCKET).uploadToSignedUrl(u.path, u.token, prepared[i].blob, { contentType: u.mime });
        if (error) throw new Error(`Upload failed: ${error.message}`);
      }));

      setStep({ kind: "reading", text: files.length > 1 ? `Reading all ${files.length} pages…` : "Reading the bill…" });
      const scanRes = await apiFetch("/api/purchases/scan", {
        method: "POST", body: JSON.stringify({ files: up.uploads.map((u: { path: string; mime: string }) => ({ path: u.path, mime: u.mime })) }),
      });
      const scan: ScanResult & { error?: string } = await scanRes.json();
      if (!scanRes.ok || !scan.lines?.length) {
        if (prepared[0].mime !== "application/pdf" && (scanRes.ok || scanRes.status === 502 || scanRes.status === 422)) {
          setErr(scanRes.status === 422 && scan.error ? scan.error :
            "Could not read the items. Try clearer photos or enter them alongside the photos.");
          setStep({ kind: "unreadable", paths: up.uploads.map((u: { path: string }) => u.path), photos: prepared.map(p => p.blob) });
          return;
        }
        throw new Error(scan.error ?? "Could not read the bill");
      }
      if (files.length > 1 && (scan.page_counts?.length !== files.length ||
        scan.page_counts.reduce((sum, n) => sum + n, 0) !== scan.lines.length)) {
        throw new Error("Could not verify all pages. Please retry before adding stock.");
      }
      setStep({ kind: "review", scan, previews: prepared.map(p => URL.createObjectURL(p.blob)) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong");
      setStep({ kind: "choose" });
    }
  }

  if (step.kind === "review") {
    return (
      <div>
        <h1 className="page-title">{step.scan ? "Review supplier bill" : "Type in supplier bill"}</h1>
        {step.scan && (
          <p className="px-4 pb-3 text-sm text-slate-600">
            Check the selected lines. Confirming updates stock and catalog details.
          </p>
        )}
        <PurchaseEditor scan={step.scan} previews={step.previews} pdf={files[0]?.type === "application/pdf"}
          onCancel={() => { setFiles([]); setStep({ kind: "choose" }); }}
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
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">New supplier bill</h1>
        <Link href="/inventory/purchases" className="text-sm text-slate-500 underline">Supplier Bills</Link>
      </div>

      <section className="card space-y-3">
        <h2 className="font-semibold"><Icon name="camera" size={18} className="inline text-emerald-700" /> Photo or PDF of the bill</h2>
        <p className="text-sm text-slate-600">
          One PDF or up to {SUPPLIER_BILL_MAX_FILES} photos in page order.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className="btn-secondary cursor-pointer">
            <Icon name="camera" size={18} /> Take photo
            <input type="file" accept="image/*" capture="environment" className="hidden" disabled={reading}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="btn-secondary cursor-pointer">
            <Icon name="paperclip" size={18} /> Photos or PDF
            <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple className="hidden" disabled={reading}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
        {files.length > 0 && (
          <ul className="space-y-1 text-sm">
            {files.map((f, i) => (
              <li key={i} className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2">
                {f.type !== "application/pdf" && <PhotoThumbnail file={f} />}
                <span className="min-w-0 flex-1 truncate">{f.type !== "application/pdf" && `Page ${i + 1} · `}{f.name}</span>
                <button className="min-h-10 text-xs text-red-600" disabled={reading} onClick={() => {
                  setStep({ kind: "choose" });
                  setErr(null);
                  setFiles(files.filter((_, j) => j !== i));
                }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <button className="btn-primary w-full" disabled={files.length === 0 || reading} onClick={readBill}>
          {reading ? step.text : `Read and review bill${files.length > 1 ? ` (${files.length} pages)` : ""}`}
        </button>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        {step.kind === "unreadable" && (
          <button className="btn-secondary w-full" onClick={() => setStep({
            kind: "review", previews: step.photos.map(photo => URL.createObjectURL(photo)),
            scan: { supplier_name: "", invoice_no: "", invoice_date: "", bill_total: null,
              lines: [], duplicate: false, model_used: "", file_paths: step.paths },
          })}>Enter items from photos</button>
        )}
      </section>

      <section className="card space-y-2">
        <button className="btn-secondary w-full" disabled={reading} onClick={() => setStep({ kind: "review", scan: null, previews: [] })}>
          <Icon name="keyboard" size={18} /> Enter manually
        </button>
      </section>
    </div>
  );
}

function PhotoThumbnail({ file }: { file: File }) {
  // A local camera file only exists in the browser. Release its URL when the thumbnail leaves the list.
  // eslint-disable-next-line @next/next/no-img-element
  return <img width={48} height={64} className="h-16 w-12 rounded object-contain" alt="" ref={node => {
    if (!node) return;
    const preview = URL.createObjectURL(file);
    node.src = preview;
    return () => URL.revokeObjectURL(preview);
  }} />;
}

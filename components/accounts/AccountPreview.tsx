import { useEffect, useState } from "react";
import { BillSheets, download } from "@/components/bill/BillDocument";
import { Icon } from "@/components/Icon";
import type { AccountDocument } from "@/lib/accountDocuments";

export function AccountPreview({ doc, close }: { doc: AccountDocument; close: () => void }) {
  const [file, setFile] = useState<File>();
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    import("@/lib/billPdf").then(({ billPdf }) => billPdf(doc.sheets, "", doc.title))
      .then(pdf => { if (active) setFile(pdf); })
      .catch(() => { if (active) setMessage("Use Print and choose Save as PDF."); });
    return () => { active = false; };
  }, [doc]);
  async function share() {
    if (!file) return;
    try {
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: doc.title });
      } else {
        download(file);
        setMessage("Attach the downloaded PDF in your messaging app.");
      }
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) setMessage("Download the PDF and attach it in your app.");
    }
  }
  return <div className="mx-auto max-w-[210mm] p-2 print:max-w-none print:p-0">
    <div className="mb-3 flex flex-wrap gap-2 print:hidden [&_button]:px-2 [&_button]:text-sm">
      <button className="btn-secondary" onClick={close}>Back</button>
      <button className="btn-primary" disabled={!file} onClick={() => file && download(file)}><Icon name="download" size={16}/> PDF</button>
      <button className="btn-secondary" disabled={!file} onClick={share}><Icon name="share" size={16}/> Share</button>
      <button className="btn-secondary" onClick={() => window.print()}><Icon name="printer" size={16}/> Print</button>
      {message && <p role="status">{message}</p>}
    </div>
    <BillSheets sheets={doc.sheets} number={1} />
  </div>;
}

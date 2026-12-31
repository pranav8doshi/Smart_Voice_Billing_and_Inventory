import { z } from "zod";
import { BILL_FORMATS, billUploadLimit, matchesContainer } from "@/lib/uploadChecks";
import { allItems } from "@/lib/inventory/pages";
import { SUPPLIER_BILL_MAX_FILES, SUPPLIER_BILLS_BUCKET } from "@/lib/config";
import { scanSupplierBill, UnreadablePage } from "@/lib/ai/billScan";
import { readSupplierPdf } from "@/lib/inventory/supplierPdf";
import { resolvePurchaseLines, type PurchaseCatalogItem, type SupplierCode } from "@/lib/matching/purchase";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin, takeQuota } from "@/lib/server/supabase";

export const maxDuration = 120;
const BUCKET = SUPPLIER_BILLS_BUCKET;

const Body = z.object({
  files: z.array(z.object({
    path: z.string().regex(/^\d{4}-\d{2}-\d{2}\/[\w-]+\.(jpg|png|webp|pdf)$/),
    mime: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
  })).min(1).max(SUPPLIER_BILL_MAX_FILES),
});

/** Return a draft for owner review. Only the review screen can submit a purchase. */
export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req, { owner: true });
    const { files } = await readBody(req, Body);
    if (new Set(files.map(f => f.path)).size !== files.length ||
      files.some(f => !f.path.endsWith("." + BILL_FORMATS[f.mime]))) {
      throw new HttpError(400, "Check the selected file types and remove duplicate pages.");
    }
    if (files.length > 1 && files.some(f => f.mime === "application/pdf")) {
      throw new HttpError(400, "Upload one PDF or photos in page order.");
    }
    await takeQuota(caller.id, "bill_scan", files.length);
    const db = supabaseAdmin();

    const blobs = await Promise.all(
      files.map(async (f) => {
        const { data, error } = await db.storage.from(BUCKET).download(f.path);
        if (error || !data) throw new HttpError(404, "Bill file unavailable. Upload the pages again.");
        if (data.size > billUploadLimit(f.mime)) throw new HttpError(413, "Use a smaller supplier bill file.");
        const bytes = new Uint8Array(await data.arrayBuffer());
        if (!matchesContainer(bytes, f.mime)) throw new HttpError(415, "Invalid bill file. Upload a photo or PDF.");
        return { data: bytes, mime: f.mime };
      }),
    );

    const items = await allItems((after, size) => db.from("items")
      .select("id, brand, description, vehicle_models, part_number").gt("id", after).order("id").limit(size));
    const catalog: PurchaseCatalogItem[] = (items ?? []).map((i) => ({ ...i, id: Number(i.id) }));

    let scan = blobs.length === 1 && blobs[0].mime === "application/pdf"
      ? await readSupplierPdf(blobs[0].data).catch(() => null) : null;
    let pageCounts: number[] | undefined;
    if (!scan) {
      try {
        const result = await scanSupplierBill(blobs, catalog, "");
        if (files.length > 1) pageCounts = result.page_counts;
        scan = result;
      } catch (e) {
        if (e instanceof UnreadablePage && files.length > 1) throw new HttpError(422, e.message);
        throw new HttpError(502, "Could not read the bill.");
      }
    }

    const supplierNorm = scan.supplier_name.trim().toLowerCase().replace(/\s+/g, " ");
    const { data: codes, error: codeError } = await db.from("supplier_item_codes")
      .select("code_key, item_id, confirmations").eq("supplier_norm", supplierNorm)
      .order("confirmations", { ascending: false });
    if (codeError) throw codeError;
    const supplierCodes: SupplierCode[] = (codes ?? [])
      .map((c) => ({ code_key: c.code_key, item_id: Number(c.item_id), confirmations: c.confirmations }));
    const lines = resolvePurchaseLines(scan.lines, catalog, supplierCodes);

    // Same supplier + invoice no already saved? Warn before the owner adds stock twice.
    let duplicate = false;
    if (scan.invoice_no.trim()) {
      const { data: dup, error: duplicateError } = await db.from("purchases").select("id")
        .eq("supplier_norm", supplierNorm).is("cancelled_at", null).ilike("invoice_no", scan.invoice_no.trim()).limit(1);
      if (duplicateError) throw duplicateError;
      duplicate = (dup ?? []).length > 0;
    }

    return Response.json({
      supplier_name: scan.supplier_name,
      invoice_no: scan.invoice_no,
      invoice_date: /^\d{4}-\d{2}-\d{2}$/.test(scan.invoice_date) ? scan.invoice_date : "",
      bill_total: scan.bill_total || null,
      lines,
      page_counts: pageCounts,
      duplicate,
      model_used: scan.model_used,
      latency_ms: scan.latency_ms,
      file_paths: files.map((f) => f.path),
    });
  });
}

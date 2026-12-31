import { z } from "zod";
import { SUPPLIER_BILL_MAX_FILES, SUPPLIER_BILLS_BUCKET } from "@/lib/config";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin, takeQuota } from "@/lib/server/supabase";

import { BILL_FORMATS } from "@/lib/uploadChecks";

const Body = z.object({
  files: z.array(z.object({ mime: z.enum(Object.keys(BILL_FORMATS) as (keyof typeof BILL_FORMATS)[]) })).min(1).max(SUPPLIER_BILL_MAX_FILES),
});

/** Owner: get signed upload URLs for the photos / PDF of one supplier bill (direct-to-storage upload). */
export async function POST(req: Request) {
  return handle(async () => {
    const caller = await requireCaller(req, { owner: true });
    const { files } = await readBody(req, Body);
    if (files.length > 1 && files.some(f => f.mime === "application/pdf")) {
      throw new HttpError(400, "Upload one PDF or photos in page order.");
    }
    await takeQuota(caller.id, "bill_upload", files.length);
    const db = supabaseAdmin();
    const day = new Date().toISOString().slice(0, 10);
    const batch = crypto.randomUUID();
    const uploads = [];
    for (const [i, f] of files.entries()) {
      const ext = BILL_FORMATS[f.mime];
      if (!ext) throw new HttpError(400, `Unsupported file type ${f.mime}. Use a photo (JPG/PNG) or PDF.`);
      const path = `${day}/${batch}-${i + 1}.${ext}`;
      const { data, error } = await db.storage.from(SUPPLIER_BILLS_BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new HttpError(500, error?.message ?? "Could not create upload URL");
      uploads.push({ path, token: data.token, mime: f.mime });
    }
    return Response.json({ uploads });
  });
}

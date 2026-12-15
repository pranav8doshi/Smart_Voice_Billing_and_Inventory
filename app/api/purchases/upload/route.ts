import { z } from "zod";
import { SUPPLIER_BILL_MAX_FILES, SUPPLIER_BILLS_BUCKET } from "@/lib/config";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
};

const Body = z.object({
  files: z.array(z.object({ mime: z.enum(Object.keys(EXT)) })).min(1).max(SUPPLIER_BILL_MAX_FILES),
});

/** Owner: get signed upload URLs for the photos / PDF of one supplier bill (direct-to-storage upload). */
export async function POST(req: Request) {
  return handle(async () => {
    await requireCaller(req, { owner: true });
    const { files } = await readBody(req, Body);
    const db = supabaseAdmin();
    const day = new Date().toISOString().slice(0, 10);
    const batch = crypto.randomUUID();
    const uploads = [];
    for (const [i, f] of files.entries()) {
      const ext = EXT[f.mime];
      if (!ext) throw new HttpError(400, `Unsupported file type ${f.mime}. Use a photo (JPG/PNG) or PDF.`);
      const path = `${day}/${batch}-${i + 1}.${ext}`;
      const { data, error } = await db.storage.from(SUPPLIER_BILLS_BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new HttpError(500, error?.message ?? "Could not create upload URL");
      uploads.push({ path, token: data.token, mime: f.mime });
    }
    return Response.json({ uploads });
  });
}

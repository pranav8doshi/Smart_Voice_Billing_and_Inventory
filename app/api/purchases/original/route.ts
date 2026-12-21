import { z } from "zod";
import { SUPPLIER_BILLS_BUCKET } from "@/lib/config";
import { handle, HttpError, readBody, requireCaller, supabaseAdmin } from "@/lib/server/supabase";

export async function POST(req: Request) {
  return handle(async () => {
    await requireCaller(req, { owner: true });
    const { id } = await readBody(req, z.object({ id: z.number().int().positive() }));
    const db = supabaseAdmin();
    const { data: bill, error } = await db.from("purchases").select("file_paths").eq("id", id).maybeSingle();
    if (error) throw error;
    const paths: string[] = bill?.file_paths ?? [];
    if (!paths.length || paths.some(path => !/^\d{4}-\d{2}-\d{2}\/[\w-]+\.(jpg|png|webp|pdf)$/.test(path))) {
      throw new HttpError(404, "Original bill unavailable.");
    }
    const result = await db.storage.from(SUPPLIER_BILLS_BUCKET).createSignedUrls(paths, 1800);
    if (result.error) throw result.error;
    const urls = paths.map(path => result.data.find(file => file.path === path)?.signedUrl);
    if (urls.some(url => !url)) throw new HttpError(404, "Original bill unavailable.");
    return Response.json({ urls }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

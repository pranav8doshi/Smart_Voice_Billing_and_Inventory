import { createClient } from "@supabase/supabase-js";
import { RECORDINGS_BUCKET, SUPPLIER_BILLS_BUCKET } from "../lib/config";
import { BILL_FORMATS, MAX_AUDIO_BYTES, MAX_DOCUMENT_BYTES } from "../lib/uploadChecks";

async function secureStorage() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase server environment");
  const { storage } = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const buckets = [
    // Older mobile clients include codec parameters. Check exact containers in the server route.
    { id: RECORDINGS_BUCKET, fileSizeLimit: MAX_AUDIO_BYTES, allowedMimeTypes: ["audio/*"] },
    { id: SUPPLIER_BILLS_BUCKET, fileSizeLimit: MAX_DOCUMENT_BYTES, allowedMimeTypes: Object.keys(BILL_FORMATS) },
  ];
  for (const { id, fileSizeLimit, allowedMimeTypes } of buckets) {
    const current = await storage.getBucket(id);
    if (current.error || !current.data || current.data.public) throw new Error("Expected a private bucket: " + id);
    const prior = current.data.allowed_mime_types;
    if (prior?.length && (prior.length !== allowedMimeTypes.length || !prior.every(t => allowedMimeTypes.includes(t)))) {
      throw new Error("Review existing MIME policy before changing " + id);
    }
    const limit = Math.min(current.data.file_size_limit ?? fileSizeLimit, fileSizeLimit);
    if (!prior?.length || current.data.file_size_limit !== limit) {
      const result = await storage.updateBucket(id, { public: false, fileSizeLimit: limit, allowedMimeTypes });
      if (result.error) throw new Error("Could not update " + id);
    }
    const { data } = await storage.getBucket(id);
    if (!data || data.public || data.file_size_limit !== limit ||
        !allowedMimeTypes.every(t => data.allowed_mime_types?.includes(t))) throw new Error("Could not verify " + id);
    console.log(id, "private", limit, "bytes", allowedMimeTypes.join(", "));
  }
}

secureStorage().catch(error => {
  console.error("Storage check failed", error instanceof Error && /^(Missing|Expected|Review|Could not)/.test(error.message) ? error.message : "");
  process.exitCode = 1;
});

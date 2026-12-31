// Limits apply to each prepared file. The app resizes phone photos before upload.
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
export const BILL_FORMATS = {
  "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
} as const;

export function billUploadLimit(mime: string) {
  return mime.split(";")[0].trim().toLowerCase() === "application/pdf" ? MAX_DOCUMENT_BYTES : MAX_PHOTO_BYTES;
}

// Check container headers independently of browser-supplied names and MIME labels.
export function matchesContainer(bytes: Uint8Array, mime: string): boolean {
  const at = (offset: number, text: string) =>
    Array.from(text).every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  switch (mime.split(";")[0].trim().toLowerCase()) {
    case "application/pdf": return at(0, "%PDF-");
    case "image/png": return at(0, "\x89PNG\r\n\x1a\n");
    case "image/jpeg": return at(0, "\xff\xd8\xff");
    case "image/webp": return at(0, "RIFF") && at(8, "WEBP");
    case "audio/webm": return at(0, "\x1a\x45\xdf\xa3");
    case "audio/ogg": return at(0, "OggS");
    case "audio/mp4": return at(4, "ftyp");
    default: return false;
  }
}

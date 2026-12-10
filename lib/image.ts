"use client";
import { BILL_PHOTO_MAX_PX } from "@/lib/config";

/**
 * Shrink a phone photo before upload (keeps bills readable, saves storage and upload time).
 * PDFs and files the browser can't decode are returned unchanged.
 */
export async function prepareBillFile(file: File): Promise<{ blob: Blob; mime: string }> {
  if (file.type === "application/pdf") return { blob: file, mime: "application/pdf" };
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, BILL_PHOTO_MAX_PX / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
    if (blob) return { blob, mime: "image/jpeg" };
  } catch {
    // fall through
  }
  if (["image/jpeg", "image/png", "image/webp"].includes(file.type)) return { blob: file, mime: file.type };
  throw new Error(`Can't read ${file.name}. Take the photo again as JPG, or use a PDF.`);
}

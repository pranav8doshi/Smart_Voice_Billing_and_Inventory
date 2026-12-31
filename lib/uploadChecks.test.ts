import { expect, it } from "vitest";
import { billUploadLimit, matchesContainer, MAX_DOCUMENT_BYTES, MAX_PHOTO_BYTES } from "./uploadChecks";

it.each([
  ["application/pdf", "%PDF-1.7"],
  ["image/jpeg", "\xff\xd8\xff\xe1"],
  ["image/png", "\x89PNG\r\n\x1a\n"],
  ["image/webp", "RIFF1234WEBP"],
  ["audio/ogg;codecs=opus", "OggS"],
  ["audio/mp4", "1234ftyp"],
  ["audio/webm;codecs=opus", "\x1a\x45\xdf\xa3"],
])("checks %s before processing", (mime, prefix) => {
  const data = Buffer.from(prefix, "latin1");
  expect(matchesContainer(data, mime)).toBe(true);
  expect(matchesContainer(data.subarray(0, 2), mime)).toBe(false);
  expect(matchesContainer(Buffer.from("plain text"), mime)).toBe(false);
});

it("keeps document and image limits separate", () => {
  expect(billUploadLimit("application/pdf")).toBe(MAX_DOCUMENT_BYTES);
  expect(billUploadLimit("Application/PDF; version=1.7")).toBe(MAX_DOCUMENT_BYTES);
  expect(billUploadLimit("image/jpeg")).toBe(MAX_PHOTO_BYTES);
  expect(matchesContainer(Buffer.from("RIFF1234WAVE"), "image/webp")).toBe(false);
  expect(matchesContainer(Buffer.from("%PDF-1.7"), "image/jpeg")).toBe(false);
});

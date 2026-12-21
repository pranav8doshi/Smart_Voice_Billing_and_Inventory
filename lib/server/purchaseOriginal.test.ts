import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/purchases/original/route";
import { HttpError, requireCaller } from "./supabase";

const { maybeSingle, createSignedUrls, from } = vi.hoisted(() => ({
  maybeSingle: vi.fn(), createSignedUrls: vi.fn(), from: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./supabase", async importOriginal => ({
  ...await importOriginal<typeof import("./supabase")>(),
  requireCaller: vi.fn(),
  supabaseAdmin: () => ({
    from,
    storage: { from: () => ({ createSignedUrls }) },
  }),
}));

function request() {
  return new Request("https://example.test/api/purchases/original", {
    method: "POST", body: JSON.stringify({ id: 8, file_paths: ["2026-12-01/unrelated.pdf"] }),
  });
}

it("checks owner access before reading private files", async () => {
  vi.clearAllMocks();
  vi.mocked(requireCaller).mockRejectedValueOnce(new HttpError(403, "Owner only"));
  const req = request();
  expect((await POST(req)).status).toBe(403);
  expect(requireCaller).toHaveBeenCalledWith(req, { owner: true });
  expect(from).not.toHaveBeenCalled();
  expect(createSignedUrls).not.toHaveBeenCalled();
});

it("signs only saved invoice paths and returns photos in page order", async () => {
  const paths = ["2026-12-01/bill-1.jpg", "2026-12-01/bill-2.jpg"];
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle };
  from.mockReturnValue(query);
  maybeSingle.mockResolvedValue({ data: { file_paths: paths } });
  createSignedUrls.mockResolvedValue({ data: [
    { path: paths[1], signedUrl: "second" }, { path: paths[0], signedUrl: "first" },
  ] });
  const result = await POST(request());
  expect(from).toHaveBeenCalledWith("purchases");
  expect(query.eq).toHaveBeenCalledWith("id", 8);
  expect(createSignedUrls).toHaveBeenCalledWith(paths, 1800);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.json()).toEqual({ urls: ["first", "second"] });
});

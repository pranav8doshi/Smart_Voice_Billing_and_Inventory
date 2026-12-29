import { afterEach, expect, it, vi } from "vitest";
import { screenPassword } from "./passwordScreen";

afterEach(() => vi.unstubAllGlobals());

it("sends only the range prefix, rejects listed passwords and ignores padding", async () => {
  const suffix = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";
  const request = vi.fn().mockResolvedValueOnce(new Response(suffix + ":3"))
    .mockResolvedValueOnce(new Response(suffix + ":0"));
  vi.stubGlobal("fetch", request);
  expect(await screenPassword("password")).toContain("breaches");
  expect(request.mock.calls[0][0]).toBe("https://api.pwnedpasswords.com/range/5BAA6");
  expect(await screenPassword("password")).toBeNull();
});

it("fails closed on missing or invalid screening results", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(new Response("invalid")));
  for (let i = 0; i < 2; i++) expect(await screenPassword("sample")).toContain("unavailable");
});

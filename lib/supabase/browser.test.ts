import { afterEach, expect, it, vi } from "vitest";
import { boundedFetch } from "./browser";

afterEach(() => vi.unstubAllGlobals());

it.each(["timeout", "caller"])("keeps %s cancellation after headers without replaying writes", async kind => {
  const request = vi.fn((_url: string, init: RequestInit) => Promise.resolve(new Response(
    new ReadableStream({
      start(stream) {
        const signal = init.signal!;
        signal.addEventListener("abort", () => stream.error(signal.reason), { once: true });
      },
    })
  )));
  vi.stubGlobal("fetch", request);
  const caller = new AbortController();
  const response = await boundedFetch("/test", { method: "POST", signal: caller.signal }, kind === "caller" ? 5000 : 25);
  const result = response.text();
  if (kind === "caller") caller.abort();
  await expect(result).rejects.toMatchObject({ name: kind === "caller" ? "AbortError" : "TimeoutError" });
  expect(request).toHaveBeenCalledTimes(1);
});

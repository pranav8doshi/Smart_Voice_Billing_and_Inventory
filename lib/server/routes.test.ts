import { expect, it, vi } from "vitest";
import { z } from "zod";
import { handle, HttpError, readBody, requireCaller } from "./supabase";
import { transition } from "./sessions";

vi.mock("server-only", () => ({}));
const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from }) }));

it.each(["{", "null", '{"qty":0}'])("returns 400 for invalid input %s", async body => {
  const req = new Request("https://example.test", { method: "POST", body });
  const res = await handle(async () => Response.json(await readBody(req, z.object({ qty: z.number().positive() }))));
  expect(res.status).toBe(400);
});

it("requires bearer credentials before accessing the database", async () => {
  const req = new Request("https://example.test", { headers: { authorization: "Basic other" } });
  await expect(requireCaller(req)).rejects.toMatchObject({ status: 401 });
});

it("keeps internal errors out of responses", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await handle(async () => { throw new HttpError(502, "private detail"); });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("private detail");
  } finally {
    log.mockRestore();
  }
});

it("reports a conflict when processing finishes after discard", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "test");
  try {
    const query = {
      update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data: null, error: null }),
    };
    from.mockReturnValue(query);
    await expect(transition("recording", ["processing"], { status: "review" })).rejects.toMatchObject({ status: 409 });
    expect(query.eq).toHaveBeenCalledWith("id", "recording");
    expect(query.in).toHaveBeenCalledWith("status", ["processing"]);
  } finally {
    vi.unstubAllEnvs();
  }
});

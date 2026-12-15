import { expect, it, vi } from "vitest";
import { POST, PATCH } from "@/app/api/users/route";
vi.mock("server-only", () => ({}));
vi.mock("./supabase", async importOriginal => ({
  ...await importOriginal<typeof import("./supabase")>(),
  requireCaller: async () => ({ role: "owner", id: "owner" }),
  supabaseAdmin: () => { throw new Error("Unexpected account write"); },
}));

it.each(["Abcdefg!", "lowercase!", "Capital123"])("rejects weak credentials before account creation or reset", async password => {
  for (const handler of [POST, PATCH]) {
    const req = new Request("https://example.test", { method: "POST", body: JSON.stringify({
      name: "Staff", email: "staff@example.com", password, user_id: "e29aa702-62d6-4f82-b9ac-5478ccaa26e6",
    }) });
    const res = await handler(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/password/i);
  }
});

import { expect, it, vi } from "vitest";
import { POST, PATCH } from "@/app/api/users/route";
vi.mock("server-only", () => ({}));
const {profile}=vi.hoisted(()=>({profile:vi.fn()}));
vi.mock("./supabase", async importOriginal => ({
  ...await importOriginal<typeof import("./supabase")>(),
  requireCaller: async () => ({ role: "owner", id: "owner" }),
  supabaseAdmin: () => ({from:()=>({select:()=>({eq:()=>({maybeSingle:profile})})})}),
}));

it("rejects owner password edits through Manage Team",async()=>{
  profile.mockResolvedValueOnce({data:{role:"owner"}});
  const response=await PATCH(new Request("https://example.test",{method:"PATCH",body:JSON.stringify({
    user_id:"e29aa702-62d6-4f82-b9ac-5478ccaa26e6",currentPassword:"test",password:"Synthetic only! "+456,
  })}));
  expect(response.status).toBe(403);
  expect((await response.json()).error).toContain("Security");
});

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

import { afterEach, expect, it, vi } from "vitest";
import { issueEditProof, requireEditProof } from "./teamEdit";
import { POST, PATCH } from "@/app/api/users/route";
vi.mock("server-only", () => ({}));
const {profile,updateUserById}=vi.hoisted(()=>({profile:vi.fn(),updateUserById:vi.fn()}));
vi.mock("./supabase", async importOriginal => ({
  ...await importOriginal<typeof import("./supabase")>(),
  requireCaller: async () => ({ role: "owner", id: "owner" }),
  supabaseAdmin: () => ({
    auth:{admin:{getUserById:async()=>({data:{user:{email:"old@example.test"}}}),updateUserById}},
    from:()=>({select:()=>({eq:()=>({maybeSingle:profile})})})}),
}));

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("rejects expired, modified, wrong-session or misdirected team verification", () => {
  vi.stubEnv("SUPABASE_SECRET_KEY","synthetic");
  vi.useFakeTimers();
  const req = (token: string) => new Request("https://example.test",{headers:{authorization: "Bearer " + token}});
  const a = req("a");
  const proof = issueEditProof(a,"owner","target");
  requireEditProof(a,"owner","target",proof);
  expect(() => requireEditProof(req("b"),"owner","target",proof)).toThrow();
  expect(() => requireEditProof(a,"other","target",proof)).toThrow();
  expect(() => requireEditProof(a,"owner","other",proof)).toThrow();
  expect(() => requireEditProof(a,"owner","target",proof+"x")).toThrow();
  vi.advanceTimersByTime(300000);
  expect(() => requireEditProof(a,"owner","target",proof)).toThrow();
});

it("only proposes another member's email change after verification", async () => {
  vi.stubEnv("SUPABASE_SECRET_KEY","synthetic");
  const user_id = "e29aa702-62d6-4f82-b9ac-5478ccaa26e6";
  const req = (proof?:string) => new Request("https://example.test",{method:"PATCH",headers:{authorization:"Bearer a"},
    body:JSON.stringify({user_id,email:"new@example.test",proof})});
  profile.mockResolvedValue({data:{role:"owner"}});
  expect((await PATCH(req())).status).toBe(403);
  expect(updateUserById).not.toHaveBeenCalled();
  updateUserById.mockResolvedValue({error:null});
  expect((await PATCH(req(issueEditProof(req(),"owner",user_id)))).status).toBe(200);
  expect(updateUserById).toHaveBeenCalledWith(user_id,{app_metadata:{team_email_request:{
    from:"old@example.test",to:"new@example.test",expires:expect.any(Number),
  }}});
});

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

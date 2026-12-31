// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StockFinder } from "./StockFinder";
import { DashboardRows } from "./DashboardRows";
import { EditUser } from "./EditUser";
import { TeamEmail } from "./TeamEmail";
import { apiFetch } from "@/lib/supabase/browser";
import { OfflineCounter } from "./OfflineCounter";
import { AccountSecurity } from "./AccountSecurity";
import { AppHeader } from "./AppHeader";
import SecurityPage from "@/app/security/page";
import { SecurityAlerts } from "./SecurityAlerts";
import { webcrypto } from "node:crypto";

const { rpc, signOut, mfa } = vi.hoisted(() => ({
  rpc: vi.fn(), signOut: vi.fn(),
  mfa: { listFactors: vi.fn(), unenroll: vi.fn(), enroll: vi.fn(), challengeAndVerify:vi.fn() },
}));
const { getUser, updateUser } = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ apiFetch: vi.fn(), supabaseBrowser: () => ({ rpc, auth: { getUser,updateUser,mfa,signOut,refreshSession:async()=>({error:null}) } }) }));
vi.mock("./AuthProvider", () => ({ useAuth: () => ({
  profile: { user_id: "staff", name: "Test Staff", role: "staff" }, session: { user: {} }, signOut,
}) }));

const parts = ["Belt", "Brake"].map((description, id) => ({
  id: id+1, description, brand: "Test", rack_location: "R"+id, barcode: "B"+id, qty: 1, mrp: 10,
}));
let root: Root;
const mount = (node: ReactNode) => act(async () => { root.render(node); });
const button = (text: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes(text))!;
const click = (text: string) => act(async () => { button(text).click(); });
beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: "staff" } } });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("confirm", vi.fn(() => true));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  rpc.mockImplementation(async (name, args) => ({ data: name==="receipt_key"?"staff:"+"ab".repeat(32):args?.task === "catalog" ? parts : null }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("identifies the member being edited without prompting for their credentials", async () => {
  const member = { name: "Member", email: "member@example.test", role: "owner" as const, user_id: "target", disabled: false };
  await mount(<EditUser user={member} isMe={false} isLastOwner={false} onSaved={vi.fn()} onClose={vi.fn()} />);
  expect(document.body.textContent).toContain("Enter your password to edit Member’s account.");
  expect(document.body.textContent).not.toContain(member.email);
  expect(document.querySelector("input")?.type).toBe("password");
  await click("Show");
  expect(document.querySelector("input")?.type).toBe("text");
  await click("Hide");
  expect(document.querySelector("input")?.type).toBe("password");
});

it("checks the signed-in owner's password first and reviews email changes before saving", async () => {
  const saved = vi.fn();
  const member = { name: "Member", email: "old@example.test", role: "owner" as const, user_id: "target", disabled: false };
  const api = vi.mocked(apiFetch);
  api.mockResolvedValueOnce(Response.json({ error: "Incorrect password" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ proof: "temporary" }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  await mount(<EditUser user={member} isMe isLastOwner onSaved={saved} onClose={vi.fn()} />);
  async function enter(value: string) {
    const input = document.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  expect(button("Change name")).toBeUndefined();
  expect(document.querySelector("#edit-title")?.textContent).toBe("Verify your identity");
  expect(document.body.textContent).toContain("Enter your password to edit your account.");
  await enter("wrong");
  await click("Verify");
  expect(document.body.textContent).toContain("Incorrect password");
  expect(button("Change email")).toBeUndefined();
  await enter("correct");
  await click("Verify");
  expect(document.querySelector("#edit-title")?.textContent).toBe("Edit details");
  expect(button("Remove owner rights").disabled).toBe(true);
  const passwordLink = document.querySelector('a[href="/security#password"]');
  expect(passwordLink?.textContent).toContain("Change password");
  expect(passwordLink?.querySelector("svg")).toBeTruthy();
  expect(passwordLink?.parentElement?.lastElementChild).toBe(passwordLink);
  expect(passwordLink?.className).toBe(button("Change email ID").className);
  await click("Change email ID");
  await enter("new@example.test");
  await click("Save");
  expect(api).toHaveBeenCalledTimes(2);
  expect(saved).not.toHaveBeenCalled();
  getUser.mockResolvedValue({ data: { user: { id: member.user_id, email: member.email } } });
  updateUser.mockResolvedValue({ error: null });
  await click("Confirm");
  expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toEqual({ user_id: "target", email: "new@example.test", proof: "temporary" });
  expect(updateUser).toHaveBeenCalledWith({ email: "new@example.test" }, expect.anything());
  expect(saved).toHaveBeenCalledOnce();
});

it("lets the recipient decline an email change without changing their login", async () => {
  const request = { from: "old@example.test", to: "new@example.test", expires: Date.now() + 60000 };
  getUser.mockResolvedValue({ data: { user: { id: "staff", email: request.from, app_metadata: { team_email_request: request } } } });
  vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({ ok: true }));
  await mount(<TeamEmail userId="staff" />);
  await click("Decline");
  expect(updateUser).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("declined");
});

it("previews five rows and expands each dashboard list independently", async () => {
  const list = (count: number, filter = "all") => (
    <DashboardRows key={filter} rows={Array.from({ length: count }, (_, i) => i + 1)}>
      {rows => <output>{rows.join(",")}</output>}
    </DashboardRows>
  );
  await mount(<>{list(6)}{list(7, "other")}{list(5, "short")}</>);
  const visible = () => Array.from(document.querySelectorAll("output"), el => el.textContent);
  expect(document.querySelectorAll("button")).toHaveLength(2);
  expect(visible()[0]).toBe("1,2,3,4,5");
  await click("Show all 6");
  expect(visible()).toEqual(["1,2,3,4,5,6", "1,2,3,4,5", "1,2,3,4,5"]);
  await click("Show fewer");
  expect(visible()[0]).toBe("1,2,3,4,5");
  await click("Show all 6");
  await mount(<>{list(6, "low")}</>);
  expect(button("Show all 6").getAttribute("aria-expanded")).toBe("false");
});

it("hides scan controls and an empty online counter even on refresh failure",async()=>{
  rpc.mockRejectedValueOnce(new Error("unavailable"));
  await mount(<><StockFinder owner/><StockFinder/><OfflineCounter/></>);
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  expect(button("History")).toBeUndefined();
  expect(button("Find rack")).toBeUndefined();
  expect(button("Counter")).toBeUndefined();
  await click("Refresh stock");
  expect(button("Camera")).toBeUndefined();
  await click("Belt");
  expect(button("Counter")).toBeDefined();
});

it("lets staff look up consecutive racks without exposing owner controls", async () => {
  vi.stubEnv("NEXT_PUBLIC_STOCK_SCANNING","true");
  await mount(<StockFinder />);
  await click("Find rack");
  await click("Belt");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("R0");
  await click("Brake");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("R1");
  expect(button("Save rack")).toBeUndefined();
});

it("keeps manual barcode lookup usable when camera scanning is unavailable", async () => {
  vi.stubEnv("NEXT_PUBLIC_STOCK_SCANNING","true");
  await mount(<StockFinder />);
  await click("Find rack");
  await click("Camera");
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/cannot scan/);
  const input = document.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "B1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("Belt")).toBeUndefined();
  await click("Brake");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("R1");
});

it("locks the part until a pending label write completes and resets fields on selection", async () => {
  vi.stubEnv("NEXT_PUBLIC_STOCK_SCANNING","true");
  await mount(<StockFinder owner />);
  await click("History");
  await click("Belt");
  const write = Promise.withResolvers<object>();
  rpc.mockReturnValueOnce(write.promise);
  await click("Save rack");
  expect(button("Find another").disabled).toBe(true);
  expect(document.querySelector("fieldset")?.disabled).toBe(true);
  await act(async () => write.resolve({ data: true }));
  await click("Find another");
  await click("Brake");
  expect(Array.from(document.querySelectorAll("input"), i => i.value)).toEqual(["R1", "B1"]);
});

it("blocks use of the old catalog after a sale syncs but refreshing stock fails", async () => {
  localStorage.setItem("shop-receipt:other:private", "not this operator's receipt");
  await mount(<OfflineCounter />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  await act(async () => { window.dispatchEvent(new Event("shop-counter")); });
  await click("Belt");
  rpc.mockResolvedValueOnce({ data: 1 }).mockRejectedValueOnce(new Error("offline"));
  await act(async ()=>{
    button("Save paid").click();
    await vi.waitFor(()=>expect(rpc).toHaveBeenCalledWith("sync_receipt",expect.anything()));
  });
  expect(localStorage.length).toBe(1);
  expect(localStorage.getItem("shop-receipt:other:private")).toBeTruthy();
  expect(button("Belt")).toBeUndefined();
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/refresh/);
  await click("Refresh stock");
  expect(button("Brake")).toBeDefined();
});

it("requires confirmation to restart abandoned setup and stops if cleanup fails", async () => {
  mfa.listFactors.mockResolvedValue({ data: { totp: [], all: [
    { id: "pending", factor_type: "totp", status: "unverified" },
  ] } });
  mfa.unenroll.mockResolvedValue({ error: new Error("offline") });
  await mount(<AccountSecurity />);
  vi.mocked(confirm).mockReturnValueOnce(false);
  await click("Set up two-step");
  expect(mfa.unenroll).not.toHaveBeenCalled();
  await click("Set up two-step");
  expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "pending" });
  expect(mfa.enroll).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Could not confirm");
  mfa.unenroll.mockResolvedValue({ error: null });
  mfa.enroll.mockResolvedValue({ data: { id: "fresh", totp: { qr_code: "data:,test", secret: "example" } } });
  await click("Set up two-step");
  expect(button("Cancel setup")).toBeDefined();
});

it("does not reset a factor verified from another tab during setup", async () => {
  mfa.listFactors.mockResolvedValueOnce({ data: { totp: [], all: [] } })
    .mockResolvedValue({ data: { totp: [{ id: "verified" }], all: [] } });
  await mount(<AccountSecurity />);
  await click("Set up two-step");
  expect(mfa.unenroll).not.toHaveBeenCalled();
  expect(mfa.enroll).not.toHaveBeenCalled();
  expect(button("Turn off two-step")).toBeDefined();
  expect(document.body.textContent).toContain("Two-step login is enabled.");
});

it("keeps the previous authenticator until the new code is verified",async()=>{
  mfa.listFactors.mockResolvedValue({data:{totp:[{id:"old"}],all:[]}});
  mfa.enroll.mockResolvedValue({data:{id:"replacement",totp:{qr_code:"data:,fixture"}}});
  mfa.challengeAndVerify.mockResolvedValueOnce({error:{status:422}}).mockResolvedValueOnce({error:null});
  mfa.unenroll.mockResolvedValue({error:null});
  await mount(<AccountSecurity staff/>);
  await click("Replace authenticator");
  for(const code of ["123456","234567"]){
    expect(mfa.unenroll).not.toHaveBeenCalled();
    await act(async()=>{
      const input=document.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,code);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await click("Verify code");
  }
  expect(mfa.challengeAndVerify).toHaveBeenCalledWith({factorId:"replacement",code:"234567"});
  expect(mfa.unenroll).toHaveBeenCalledWith({factorId:"old"});
});

it("requires a fresh code before authorizing removal and signing out other sessions",async()=>{
  mfa.listFactors.mockResolvedValue({data:{totp:[{id:"active"}],all:[]}});
  signOut.mockResolvedValue({error:null});
  mfa.unenroll.mockResolvedValue({error:null});
  mfa.challengeAndVerify.mockResolvedValueOnce({error:{status:422}}).mockResolvedValueOnce({error:null});
  await mount(<AccountSecurity/>);
  await click("Turn off");
  for(const code of ["123456","234567"]){
    expect(mfa.unenroll).not.toHaveBeenCalled();
    await act(async()=>{
      const input=document.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,code);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await click("Verify code");
  }
  expect(signOut).toHaveBeenCalledWith({scope:"others"});
  expect(rpc).toHaveBeenCalledWith("set_mfa_preference",{allow_password_only:true});
  expect(mfa.unenroll).toHaveBeenCalledWith({factorId:"active"});
});

it("switches setup methods without re-enrollment and supports pasted codes and retries",async()=>{
  mfa.listFactors.mockResolvedValue({data:{totp:[],all:[]}});
  mfa.enroll.mockResolvedValue({data:{id:"new-factor",totp:{qr_code:"data:,test",secret:"SAMPLEONLY"}}});
  mfa.challengeAndVerify.mockResolvedValueOnce({error:{status:422}}).mockResolvedValueOnce({error:null});
  await mount(<AccountSecurity staff/>);
  await click("Set up two-step");
  expect(document.querySelector("img")?.getAttribute("width")).toBe("256");
  expect(document.body.textContent).not.toContain("SAMPLEONLY");
  await click("Enter key");
  expect(document.querySelector("img")).toBeNull();
  expect(document.querySelector("code")?.textContent).toBe("SAMPLEONLY");
  await click("Scan QR");
  expect(mfa.enroll).toHaveBeenCalledTimes(1);
  const input=document.querySelector("input")!;
  const enter=(code:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,code);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await enter("012 345");
  await click("Verify code");
  expect(mfa.challengeAndVerify).toHaveBeenCalledWith({factorId:"new-factor",code:"012345"});
  expect(input.value).toBe("");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("next code");
  await enter("234567");
  mfa.listFactors.mockResolvedValue({data:{totp:[{id:"new-factor"}]}});
  await click("Verify code");
  expect(document.querySelector("img")).toBeNull();
  expect(document.body.textContent).toContain("Two-step login enabled.");
});

it("recovers from failed security checks and displays only verified results",async()=>{
  rpc.mockRejectedValueOnce(new Error("offline"));
  await mount(<SecurityAlerts history/>);
  expect(document.body.textContent).toContain("Security check unavailable");
  expect(document.body.textContent).not.toContain("No recent");
  rpc.mockResolvedValueOnce({data:[]}).mockResolvedValueOnce({data:{verified:"2020-01-01"}});
  await act(async()=>{document.dispatchEvent(new Event("visibilitychange"));});
  expect(document.body.textContent).toContain("Backup overdue");
  const now=new Date().toISOString();
  rpc.mockResolvedValueOnce({data:[{occurred:now}]}).mockResolvedValueOnce({data:{verified:now}});
  await mount(<SecurityAlerts/>);
  await act(async()=>{window.dispatchEvent(new Event("online"));});
  expect(document.querySelector("a")?.getAttribute("href")).toBe("/security#security-events");
  await mount(null);
  rpc.mockClear();
  await act(async()=>{window.dispatchEvent(new Event("online"));});
  expect(rpc).not.toHaveBeenCalled();
});

it("keeps an unsold snapshot after a lost connection and retries a failed write only once",async()=>{
  await mount(<OfflineCounter/>);
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  rpc.mockRejectedValueOnce(new Error("offline"));
  await click("Refresh stock");
  await click("Belt");
  const write=vi.spyOn(Storage.prototype,"setItem").mockImplementationOnce(()=>{throw new Error("full");});
  try{
    await act(async()=>{
      button("Save paid").click();
      button("Save paid").click();
      await vi.waitFor(()=>expect(write).toHaveBeenCalledTimes(1));
    });
    expect(document.body.textContent).toContain("Could not save");
    expect(button("Save paid").disabled).toBe(false);
    await act(async()=>{
      button("Save paid").click();
      await vi.waitFor(()=>expect(rpc).toHaveBeenCalledWith("sync_receipt",expect.anything()));
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(localStorage.length).toBe(1);
  }finally{write.mockRestore();}
});

it("shows staff only personal security controls and skips owner data requests", async () => {
  mfa.listFactors.mockResolvedValue({ data:{totp:[],all:[]} });
  await mount(<SecurityPage />);
  expect(document.body.textContent).toContain("Test Staff");
  expect(document.body.textContent).toContain("My sessions");
  expect(document.body.textContent).not.toContain("Database backups");
  expect(rpc.mock.calls.map(([name])=>name)).toEqual(["my_devices"]);
});

it("keeps logout available after a network failure", async () => {
  signOut.mockRejectedValueOnce(new Error("offline"));
  await mount(<AppHeader />);
  await click("Log out");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Logout could not be confirmed");
  expect(button("Log out").disabled).toBe(false);
});

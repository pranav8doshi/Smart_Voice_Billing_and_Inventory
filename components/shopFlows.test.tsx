// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StockFinder } from "./StockFinder";
import { OfflineCounter } from "./OfflineCounter";
import { AccountSecurity } from "./AccountSecurity";
import { AppHeader } from "./AppHeader";
import { webcrypto } from "node:crypto";

const { rpc, signOut, mfa } = vi.hoisted(() => ({
  rpc: vi.fn(), signOut: vi.fn(),
  mfa: { listFactors: vi.fn(), unenroll: vi.fn(), enroll: vi.fn() },
}));
vi.mock("@/lib/supabase/browser", () => ({ supabaseBrowser: () => ({ rpc, auth: { mfa } }) }));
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
});

it("lets staff look up consecutive racks without exposing owner controls", async () => {
  await mount(<StockFinder />);
  await click("Find rack");
  await click("Belt");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("R0");
  await click("Brake");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("R1");
  expect(button("Save rack")).toBeUndefined();
});

it("keeps manual barcode lookup usable when camera scanning is unavailable", async () => {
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
  expect(button("Turn off two-step")).toBeUndefined();
  expect(document.body.textContent).toContain("required for owners");
});

it("keeps logout available after a network failure", async () => {
  signOut.mockRejectedValueOnce(new Error("offline"));
  await mount(<AppHeader />);
  await click("Log out");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Logout could not be confirmed");
  expect(button("Log out").disabled).toBe(false);
});

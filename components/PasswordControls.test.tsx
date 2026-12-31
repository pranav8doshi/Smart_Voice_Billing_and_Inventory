// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ForgotPassword, PasswordForm, ResetPassword, recoveryLink } from "./PasswordControls";

const {auth,confirmAuth,screen}=vi.hoisted(()=>({
  auth:{getSession:vi.fn(),updateUser:vi.fn(),signOut:vi.fn(),exchangeCodeForSession:vi.fn(),setSession:vi.fn(),
    resetPasswordForEmail:vi.fn(),mfa:{listFactors:vi.fn(),challengeAndVerify:vi.fn()}},
  confirmAuth:{signInWithPassword:vi.fn(),signOut:vi.fn()},screen:vi.fn(),
}));
vi.mock("@/lib/supabase/browser",()=>({
  passwordClient:(recovery:boolean)=>({auth:recovery?auth:confirmAuth}),
  supabaseBrowser:()=>({auth}),boundedFetch:screen,
}));

const session={user:{id:"buyer",email:"fixture@example.test"},access_token:"fixture"};
const next="Example only! "+123456;
let root:Root;
const mount=(node:ReactNode)=>act(async()=>{root.render(<StrictMode>{node}</StrictMode>);});
const click=(text:string)=>act(async()=>{Array.from(document.querySelectorAll("button")).find(b=>b.textContent?.includes(text))!.click();});
const fill=(...values:string[])=>act(async()=>{
  document.querySelectorAll("input").forEach((input,i)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,values[i]);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
});
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  root=createRoot(document.body.appendChild(document.createElement("div")));
  auth.getSession.mockResolvedValue({data:{session}});
  auth.signOut.mockResolvedValue({error:null});
  auth.updateUser.mockResolvedValue({error:null});
  confirmAuth.signOut.mockResolvedValue({error:null});
  confirmAuth.signInWithPassword.mockResolvedValue({data:session,error:null});
  screen.mockResolvedValue(Response.json({ok:true}));
});
afterEach(async()=>{
  await act(async()=>root.unmount());
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reveals fields independently, estimates locally and clears on cancel",async()=>{
  await mount(<PasswordForm userId="buyer"/>);
  await click("Change Password");
  await fill("old","short","short");
  expect(document.body.textContent).toContain("Weak");
  await click("Show");
  const types=()=>Array.from(document.querySelectorAll("input"),i=>i.type);
  expect(types()).toEqual(["text","password","password"]);
  await click("Hide");
  await fill("old","Copper river! Glass Meadow","different");
  expect(document.body.textContent).toContain("Strong");
  expect(screen).not.toHaveBeenCalled();
  await click("Cancel");
  await click("Change Password");
  expect(types()).toEqual(["password","password","password"]);
  expect(document.querySelectorAll('input')[1].value).toBe("");
});

it("checks matching passwords and the current login before screening or writing",async()=>{
  await mount(<PasswordForm userId="buyer"/>);
  await click("Change Password");
  await fill("old",next,"mismatch");
  await click("Save new");
  expect(confirmAuth.signInWithPassword).not.toHaveBeenCalled();
  confirmAuth.signInWithPassword.mockResolvedValueOnce({error:{status:400}});
  await fill("incorrect",next,next);
  await click("Save new");
  expect(screen).not.toHaveBeenCalled();
  expect(auth.updateUser).not.toHaveBeenCalled();
  await fill("old",next,next);
  await click("Save new");
  expect(confirmAuth.signOut).toHaveBeenCalledWith({scope:"local"});
  expect(auth.updateUser).toHaveBeenCalledWith({password:next,current_password:"old"});
  expect(auth.signOut).toHaveBeenCalledWith({scope:"others"});
});

it("stops when the password safety check fails",async()=>{
  screen.mockResolvedValueOnce(Response.json({error:"Unavailable"},{status:503}));
  await mount(<PasswordForm userId="buyer"/>);
  await click("Change Password");
  await fill("old",next,next);
  await click("Save new");
  expect(auth.updateUser).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Unavailable");
});

it("gives a generic response and uses only the application origin for recovery",async()=>{
  auth.resetPasswordForEmail.mockResolvedValue({error:null});
  await mount(<ForgotPassword email={session.user.email} back={vi.fn()}/>);
  await click("Send reset link");
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(session.user.email,{redirectTo:location.origin+"/"});
  expect(document.body.textContent).toContain("If an account matches");
});

it("keeps email limits distinct from incorrect passwords and prevents repeated requests",async()=>{
  vi.useFakeTimers();
  auth.resetPasswordForEmail.mockResolvedValue({error:{status:429,code:"over_email_send_rate_limit"}});
  await mount(<ForgotPassword email={session.user.email} back={vi.fn()}/>);
  await click("Send reset link");
  expect(document.body.textContent).toContain("sending limit");
  await click("Retry in");
  expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
  await act(async()=>{vi.advanceTimersByTime(61000);});
  expect(document.body.textContent).toContain("Send reset link");
});

it("accepts a new email link without the original browser and still requires MFA",async()=>{
  const link=recoveryLink(new URL("https://example.test/#type=recovery&access_token=test&refresh_token=sample"));
  auth.setSession.mockResolvedValue({data:{session}});
  auth.mfa.listFactors.mockResolvedValue({data:{totp:[{id:"factor"}]}});
  await mount(<ResetPassword link={link}/>);
  expect(auth.setSession).toHaveBeenCalledTimes(1);
  expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Verify your authenticator");
  expect(document.querySelector('input[type="password"]')).toBeNull();
});

it("rejects incomplete or unrelated email links",()=>{
  for(const hash of ["type=recovery&access_token=test","type=signup&access_token=test&refresh_token=sample","type=recovery&error=expired"]){
    expect(recoveryLink(new URL("https://example.test/#"+hash))).toEqual({code:""});
  }
});

it.each([null,"signup"])("rejects invalid and non-recovery callbacks (%s)",async redirectType=>{
  auth.exchangeCodeForSession.mockResolvedValue({data:{session,redirectType},error:redirectType?null:{}});
  await mount(<ResetPassword link={{code:"unused"}}/>);
  expect(document.querySelector("input")).toBeNull();
  expect(auth.updateUser).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("expired");
});

it("requires verified MFA, exchanges the code once, and signs out after recovery",async()=>{
  auth.exchangeCodeForSession.mockResolvedValue({data:{session,redirectType:"recovery"}});
  auth.mfa.listFactors.mockResolvedValue({data:{totp:[{id:"factor"}]}});
  auth.mfa.challengeAndVerify.mockResolvedValueOnce({error:{status:422}}).mockResolvedValue({error:null});
  await mount(<ResetPassword link={{code:"unused"}}/>);
  expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  await fill("123456");
  await click("Verify code");
  expect(document.querySelector('input[type="password"]')).toBeNull();
  await fill("234567");
  await click("Verify code");
  await fill(next,next);
  await click("Save new");
  expect(confirmAuth.signInWithPassword).not.toHaveBeenCalled();
  expect(auth.updateUser).toHaveBeenCalledWith({password:next});
  expect(auth.signOut).toHaveBeenCalledWith({scope:"global"});
});

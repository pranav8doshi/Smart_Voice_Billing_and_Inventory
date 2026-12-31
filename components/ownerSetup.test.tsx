// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect,it,vi } from "vitest";
import { AuthProvider } from "./AuthProvider";

const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("@/lib/supabase/browser",()=>({supabaseBrowser:()=>({
  auth:{
    getSession:async()=>({data:{session:{user:{id:"owner"}}}}),
    onAuthStateChange:()=>({data:{subscription:{unsubscribe:vi.fn()}}}),
    mfa:{listFactors:async()=>({data:{totp:[],all:[]}})},
  },
  rpc,
  from:()=>({select:()=>({eq:()=>({abortSignal:()=>({maybeSingle:async()=>({data:null,error:null})})})})}),
})}));

it.each([true,false])("offers enrollment only for an eligible unconfigured owner (%s)",async allowed=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  rpc.mockImplementation(name=>name==="owner_setup_needed"
    ? {abortSignal:async()=>({data:allowed})} : Promise.resolve({data:null}));
  const div=document.createElement("div");
  const root=createRoot(div);
  try {
    await act(async()=>{root.render(<AuthProvider>Private records</AuthProvider>);});
    expect(div.textContent).not.toContain("Private records");
    expect(div.textContent?.includes("Set up two-step login")).toBe(allowed);
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

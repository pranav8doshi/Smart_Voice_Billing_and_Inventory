"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { boundedFetch, passwordClient, supabaseBrowser } from "@/lib/supabase/browser";
import { PASSWORD_HINT, passwordError } from "@/lib/validation";
import { AuthenticatorCode } from "./AuthenticatorCode";
import { Icon } from "./Icon";

export function ForgotPassword({email,back}:{email:string;back:()=>void}) {
  const [address,setAddress]=useState(email);
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState("");
  const [wait,setWait]=useState(0);
  const sending=useRef(false);
  const cooldown="shop-reset-retry";
  useEffect(()=>{
    function tick(){
      try{setWait(Math.min(60,Math.max(0,Math.ceil((Number(sessionStorage.getItem(cooldown))-Date.now())/1000)))||0);}
      catch{setWait(value=>Math.max(0,value-1));}
    }
    tick();
    const timer=setInterval(tick,1000);
    return ()=>clearInterval(timer);
  },[]);
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(sending.current||wait)return;
    sending.current=true;
    setBusy(true);
    setError("");
    try{
      const {error}=await passwordClient("link").auth.resetPasswordForEmail(address.trim(),{redirectTo:window.location.origin+"/"});
      if(error?.status===429){
        setError(error.code==="over_email_send_rate_limit"
          ?"The email service has reached its sending limit. Check your inbox and spam for the last link. The service may need up to an hour before it can send again."
          :"Reset requests are temporarily limited. Check your inbox before requesting another link.");
      }else if(error && error.code!=="user_not_found"){
        setError("Could not request a link. Please try again later.");
        return;
      }else setSent(true);
      setWait(60);
      try{sessionStorage.setItem(cooldown,String(Date.now()+60000));}catch{/* In-memory countdown still works. */}
    }catch{setError("Check your internet connection and try again.");}
    finally{sending.current=false;setBusy(false);}
  }
  return <form className="card w-full max-w-sm space-y-4 text-left" onSubmit={submit}>
    <Icon name="shield" size={28} className="text-emerald-700"/>
    <h1 className="text-xl font-semibold">{sent?"Check your email":"Forgot password?"}</h1>
    <p className="text-sm text-slate-600">{sent?"If an account matches that email, a reset link will arrive shortly. Check your spam folder too.":"Enter your shop login email to request a password reset link."}</p>
    {!sent &&
      <label className="block text-sm font-medium">Email
        <input type="email" autoComplete="email" required className="input mt-1" disabled={busy} value={address} onChange={e=>setAddress(e.target.value)}/>
      </label>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className="btn-primary w-full" disabled={busy||wait>0}>{busy?"Requesting…":wait?"Retry in "+wait+"s":sent?"Resend reset link":"Send reset link"}</button>
    <button type="button" className="btn-secondary w-full" disabled={busy} onClick={back}>Back to login</button>
  </form>;
}

export function PasswordField({label,value,onChange,busy,current=false}:{
  label:string; value:string; onChange:(value:string)=>void; busy:boolean; current?:boolean;
}){
  const id=useId();
  const [visible,setVisible]=useState(false);
  const show=visible&&!busy;
  return <div>
    <label htmlFor={id} className="block font-medium">{label}</label>
    <div className="relative mt-1">
      <input id={id} className="input pr-16" type={show?"text":"password"} required disabled={busy}
        autoComplete={current?"current-password":"new-password"} value={value} onChange={e=>onChange(e.target.value)}/>
      <button type="button" disabled={busy} aria-controls={id} aria-label={(show?"Hide ":"Show ")+label.toLowerCase()}
        onClick={()=>setVisible(!visible)} className="absolute inset-y-0 right-0 min-w-16 rounded-lg font-medium text-emerald-800 hover:bg-emerald-50">
        {show?"Hide":"Show"}
      </button>
    </div>
  </div>;
}

function PasswordStrength({value}:{value:string}){
  if(!value)return null;
  const chars=Array.from(value.trim().toLowerCase());
  const variety=new Set(chars).size;
  const weak=passwordError(value)||variety<7||/(password|qwerty|123456|abcdef)|^(.{1,8})\1+$/i.test(value);
  const level=weak?1:chars.length>=20&&variety>=12?3:2;
  return <div role="status" className="space-y-1 text-xs font-medium">
    <div className="flex gap-1" aria-hidden="true">
      {[1,2,3].map(n=><span key={n} className={"h-1.5 flex-1 rounded-full "+(n>level?"bg-slate-200":level===1?"bg-red-500":level===2?"bg-amber-500":"bg-emerald-600")}/>)}
    </div>
    Estimated strength · {level===1?"Weak":level===2?"Fair":"Strong"}
  </div>;
}

export function PasswordForm({userId,recovery}:{userId:string;recovery?:SupabaseClient}) {
  const [current,setCurrent]=useState("");
  const [next,setNext]=useState("");
  const [repeat,setRepeat]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [success,setSuccess]=useState("");
  const [open,setOpen]=useState(!!recovery);
  function clear(){setCurrent("");setNext("");setRepeat("");}
  async function submit(e:FormEvent){
    e.preventDefault();
    if(busy)return;
    setSuccess("");
    const issue=passwordError(next);
    if(issue)return setError(issue);
    if(next!==repeat)return setError("The new passwords don’t match.");
    if(!recovery && next===current)return setError("Choose a different password.");
    setBusy(true);
    setError("");
    try{
      const auth=(recovery??supabaseBrowser()).auth;
      const {data:{session}}=await auth.getSession();
      if(!session||session.user.id!==userId||!session.user.email)return setError("Session expired. Sign in or request a fresh link.");
      if(!recovery){
        const check=passwordClient(false).auth;
        const result=await check.signInWithPassword({email:session.user.email,password:current});
        if(result.error||result.data.user?.id!==userId){
          return setError(result.error?.status===429?"Too many attempts. Try again later.":"Could not confirm your current password.");
        }
        const logout=await check.signOut({scope:"local"});
        if(logout.error)return setError("Could not finish verification. Please retry.");
      }
      const res=await boundedFetch("/api/account/password-check",{method:"POST",
        headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},
        body:JSON.stringify({password:next})});
      const body=await res.json();
      if(!res.ok||body.ok!==true)return setError(body.error||"Password check failed. Please retry.");
      if((await auth.getSession()).data.session?.user.id!==userId)return setError("Login changed. Please start again.");
      const {error}=await auth.updateUser(recovery?{password:next}:{password:next,current_password:current});
      if(error){
        if(error.code==="same_password")return setError("Choose a different password.");
        if(error.status===429)return setError("Too many attempts. Wait and try again.");
        return setError("Could not update your password. Sign in again or request a new reset link.");
      }
      clear();
      const logout=await auth.signOut({scope:recovery?"global":"others"}).catch(()=>({error:true}));
      setSuccess(logout.error?"Password changed. Sign-out could not be confirmed. Check your other sessions.":recovery?"Password reset. Sign in with your new password.":"Password changed. Other sessions signed out.");
      setOpen(false);
    }catch{setError("Could not confirm the password change. Check your connection and sign in again.");}
    finally{setBusy(false);setCurrent("");}
  }
  return <section id="password" className="card min-w-0 scroll-mt-20 space-y-3 text-left text-sm">
    <h2 className="text-base font-semibold">{recovery?"Reset password":"Password"}</h2>
    {success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-950">{success}</p>}
    {open ? <form className="space-y-3" onSubmit={submit}>
      {!recovery && <PasswordField label="Current password" current value={current} onChange={setCurrent} busy={busy}/>}
      <PasswordField label="New password" value={next} onChange={setNext} busy={busy}/>
      <PasswordStrength value={next}/>
      <p className="text-xs leading-5 text-slate-600">{PASSWORD_HINT}</p>
      <PasswordField label="Confirm new password" value={repeat} onChange={setRepeat} busy={busy}/>
      <p className="text-xs text-slate-600">This signs out other devices. Sync pending bills first.</p>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button className="btn-primary w-full" disabled={busy}>{busy?"Saving…":"Save new password"}</button>
      {!recovery && <button type="button" className="btn-secondary w-full" disabled={busy} onClick={()=>{clear();setOpen(false);}}>Cancel</button>}
    </form> : !recovery && <button className="btn-secondary w-full" onClick={()=>{setSuccess("");setError("");setOpen(true);}}>Change Password</button>}
  </section>;
}

export type RecoveryLink={code:string;flowId?:string}|{access_token:string;refresh_token:string};
export function recoveryLink(url:URL):RecoveryLink{
  const hash=new URLSearchParams(url.hash.slice(1));
  if(hash.has("error")||url.searchParams.has("error"))return {code:""};
  if(hash.get("type")==="recovery"){
    const access_token=hash.get("access_token"),refresh_token=hash.get("refresh_token");
    return access_token&&refresh_token?{access_token,refresh_token}:{code:""};
  }
  return {code:url.searchParams.get("code")??"",flowId:url.searchParams.get("sb_flow_id")??undefined};
}
async function openLink(link:RecoveryLink){
  // Keep old PKCE links usable in the requesting browser. New links use a
  // separate in-memory client and never replace the current shop session.
  const legacy="code" in link;
  if(legacy&&!link.code)throw new Error();
  const client=passwordClient(legacy?true:"link");
  const {data,error}=legacy
    ? await client.auth.exchangeCodeForSession(link.code,link.flowId?{flowId:link.flowId}:undefined)
    : await client.auth.setSession(link);
  if(error||!data.session||(legacy&&(!("redirectType" in data)||data.redirectType!=="recovery")))throw new Error();
  const factors=await client.auth.mfa.listFactors();
  if(factors.error)throw new Error();
  return {client,user:data.session.user,factor:factors.data.totp[0]?.id};
}

export function ResetPassword({link}:{link:RecoveryLink}){
  const attempt=useRef<ReturnType<typeof openLink>|null>(null);
  const [result,setResult]=useState<Awaited<ReturnType<typeof openLink>>|null>();
  const [verified,setVerified]=useState(false);
  useEffect(()=>{
    let mounted=true;
    attempt.current??=openLink(link);
    attempt.current.then(value=>{if(mounted)setResult(value);},()=>{if(mounted)setResult(null);});
    return ()=>{mounted=false;};
  },[link]);
  return <div className="w-full max-w-sm space-y-4 text-left">
    {result===undefined?<p role="status">Checking your reset link…</p>:!result?
      <p className="card" role="alert">Unable to verify this link. Open the latest reset email. If the link expired or was already used, request a new one.</p>:
      <>
        <p className="break-all text-center text-sm font-medium">{result.user.email}</p>
        {result.factor&&!verified?<section className="card space-y-3">
          <h1 className="text-lg font-semibold">Verify your authenticator</h1>
          <AuthenticatorCode client={result.client} factorId={result.factor} onVerified={()=>setVerified(true)}/>
        </section>:<PasswordForm recovery={result.client} userId={result.user.id}/>}
      </>}
    <button className="btn-secondary w-full" onClick={async()=>{
      if(result)await result.client.auth.signOut({scope:"local"}).catch(()=>null);
      window.location.replace("/");
    }}>Back to login</button>
  </div>;
}

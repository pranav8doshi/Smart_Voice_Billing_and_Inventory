"use client";
import { useState } from "react";
import { AuthenticatorCode } from "./AuthenticatorCode";
import { Icon } from "./Icon";

type Props = {
  setup: { id:string; qr:string; secret:string };
  busy:boolean;
  onCancel:()=>void;
  onVerified:()=>void;
};

export function AuthenticatorSetup({setup,busy,onCancel,onVerified}:Props) {
  const [manual,setManual]=useState(false);
  const [copyStatus,setCopyStatus]=useState("");
  const [checking,setChecking]=useState(false);
  async function copyKey(){
    try{
      await navigator.clipboard.writeText(setup.secret);
      setCopyStatus("Key copied. Clear your clipboard after pasting.");
    }catch{
      setCopyStatus("Select the key above and copy it manually.");
    }
  }
  return <div className="space-y-4 text-left print:hidden">
    <div className="grid items-start gap-5 @2xl:grid-cols-2 @2xl:gap-7">
      <div className="min-w-0 space-y-3">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <span className="grid size-6 place-items-center rounded-full bg-emerald-100 text-sm text-emerald-900">1</span>
          Add your account
        </h3>
        <div role="group" aria-label="Setup method" className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
          {[false,true].map(mode=><button key={String(mode)} type="button" aria-pressed={manual===mode}
            className="min-h-12 rounded-lg px-1 text-sm font-medium text-slate-600 aria-pressed:bg-white aria-pressed:text-emerald-800 aria-pressed:shadow-sm"
            onClick={()=>{setManual(mode);setCopyStatus("");}}>{mode?"Enter key":"Scan QR code"}</button>)}
        </div>
        {manual ? <>
          <p className="text-slate-600">On this phone, open your authenticator app. Add an account, choose <b>Enter a setup key</b> and select <b>Time based</b>.</p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="section-title mb-2">Private setup key</p>
            <code className="block select-all break-all font-mono text-base leading-7 tracking-wider">{setup.secret}</code>
          </div>
          <button type="button" className="btn-secondary w-full" onClick={copyKey}>Copy setup key</button>
          {copyStatus && <p role="status" className="text-xs text-slate-600">{copyStatus}</p>}
        </> : <>
          <p className="text-slate-600">In your authenticator app, tap <b>+</b> and choose <b>Scan a QR code</b>.</p>
          <div className="mx-auto w-full max-w-[288px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            {/* The enrollment QR stays on device. Never send it through image optimization. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} width={256} height={256} draggable={false} className="aspect-square w-full object-contain"
              alt="Authenticator setup QR code" onError={()=>setManual(true)}/>
          </div>
          <button type="button" className="min-h-12 w-full text-sm font-semibold text-emerald-800 underline underline-offset-4"
            onClick={()=>setManual(true)}>Using this phone? Enter a key instead</button>
        </>}
      </div>
      <div className="min-w-0 space-y-3 border-t border-slate-200 pt-4 @2xl:border-0 @2xl:pt-0">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <span className="grid size-6 place-items-center rounded-full bg-emerald-100 text-sm text-emerald-900">2</span>
          Verify your account
        </h3>
        <p className="text-slate-600">Enter the current code from the account you just added.</p>
        <AuthenticatorCode factorId={setup.id} onVerified={onVerified} onChecking={setChecking} disabled={busy}/>
        <div className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-xs leading-5 text-emerald-950">
          <Icon name="shield" size={18} className="mt-0.5 shrink-0"/>
          <p>Keep the QR code and setup key private. Store a backup in a secure place before verifying.</p>
        </div>
        <button type="button" className="min-h-12 w-full font-medium text-slate-600 underline underline-offset-4" disabled={busy||checking} onClick={onCancel}>Cancel setup</button>
      </div>
    </div>
  </div>;
}

"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { useAuth } from "./AuthProvider";
import { Finder } from "./StockFinder";
import { tool, type Stock } from "@/lib/shopTools";
import { formatDate, isoDate, rupees } from "@/lib/format";
import { supabaseBrowser } from "@/lib/supabase/browser";

import { importReceiptKey, protectReceipt, readPending, type Receipt } from "@/lib/offlineReceipts";

export function OfflineCounter(){
  const {profile}=useAuth();
  return <Counter key={profile.user_id} user={profile.user_id}/>;
}

function Counter({user}:{user:string}) {
  const prefix="shop-receipt:"+user+":";
  const [catalog,setCatalog]=useState<Stock[]>([]);
  const [pending,setPending]=useState<Receipt[]>([]);
  const [unreadable,setUnreadable]=useState<string[]>([]);
  const [migrationFailed,setMigrationFailed]=useState(false);
  const [cart,setCart]=useState<Stock[]>([]);
  const [payment,setPayment]=useState<"cash"|"upi">("cash");
  const [online,setOnline]=useState(true);
  const [msg,setMsg]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const syncing=useRef(false);
  const key=useRef<CryptoKey|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const refresh=useCallback(async()=>{
    if(syncing.current)return;
    syncing.current=true;
    setBusy(true);
    let loaded=false;
    try{
      setOnline(navigator.onLine);
      if(!key.current){
        if(!navigator.onLine)return;
        const result=await supabaseBrowser().rpc("receipt_key");
        if(result.error)throw result.error;
        key.current=await importReceiptKey(user,result.data);
      }
      const {receipts:queue,unreadable,migrationFailed}=await readPending(key.current,user,localStorage);
      setUnreadable(unreadable);
      setMigrationFailed(migrationFailed);
      loaded=true;
      setPending(queue);
      if(!navigator.onLine)return;
      setError("");
      for(const receipt of queue){
        const {data,error}=await supabaseBrowser().rpc("sync_receipt",{payload:receipt});
        if(error||!data){
          setError("Pending "+receipt.request_id.slice(0,8)+" · "+(error?.message||"Check your connection.")+" Review before billing again.");
          break;
        }
        // A confirmed sale consumes stock even if the following catalog read fails.
        setCatalog([]);
        localStorage.removeItem(prefix+receipt.request_id);
        setPending(current=>current.filter(r=>r.request_id!==receipt.request_id));
        setMsg("Synced "+receipt.request_id.slice(0,8)+". See Past Bills for the final invoice.");
      }
      setCatalog(await tool<Stock[]>("catalog"));
    }catch{
      if(!loaded)setCatalog([]);
      setError("Could not refresh. Check browser storage and your connection, then retry. Do not clear pending receipts.");
    }
    finally{syncing.current=false;setBusy(false);}
  },[prefix,user]);
  useEffect(()=>{
    const el=dialog.current!;
    const show=()=>{if(!el.open)el.showModal();void refresh();};
    const offline=()=>setOnline(false);
    const update=(event:StorageEvent)=>{
      if(event.key!==null&&!event.key.startsWith(prefix))return;
      if(event.newValue===null)setCatalog([]);
      void refresh();
    };
    const timer=setTimeout(refresh,0);
    window.addEventListener("online",refresh);
    window.addEventListener("offline",offline);
    window.addEventListener("storage",update);
    window.addEventListener("shop-counter",show);
    return ()=>{
      clearTimeout(timer);
      window.removeEventListener("online",refresh);
      window.removeEventListener("offline",offline);
      window.removeEventListener("storage",update);
      window.removeEventListener("shop-counter",show);
      el.close();
    };
  },[refresh,prefix]);
  const total=cart.reduce((n,r)=>n+Math.round(r.mrp*100)*r.qty,0)/100;
  function available(id:number) {
    const stock=catalog.find(r=>r.id===id)?.qty??0;
    return stock-pending.reduce((n,r)=>n+(r.lines.find(l=>l.item_id===id)?.qty??0),0);
  }
  function adjust(item:Stock,delta:number){
    if(syncing.current)return;
    const line=cart.find(r=>r.id===item.id);
    const qty=(line?.qty??0)+delta;
    if(qty>available(item.id)&&delta>0){setMsg("Not enough available stock in this snapshot.");return;}
    setMsg("");
    setCart(line?cart.map(r=>r.id===item.id?{...r,qty}:r).filter(r=>r.qty>0):[...cart,{...item,qty}]);
  }
  async function save(){
    if(!cart.length||busy||syncing.current||!catalog.length||!key.current||unreadable.length)return;
    if(cart.some(r=>catalog.find(i=>i.id===r.id)?.mrp!==r.mrp))return setMsg("Price changed. Remove and re-add the affected part.");
    if(cart.some(r=>r.qty>available(r.id)))return setMsg("Stock changed. Please check quantities.");
    const receipt:Receipt={request_id:crypto.randomUUID(),operator:user,payment_mode:payment,
      bill_date:isoDate(formatDate(new Date())),received:total,
      lines:cart.map(r=>({item_id:r.id,qty:r.qty,unit_price:r.mrp,source:"manual"}))};
    syncing.current=true;
    setBusy(true);
    try {
      const slot=prefix+receipt.request_id;
      localStorage.setItem(slot,await protectReceipt(key.current,slot,receipt));
    }catch{return setError("Could not save on this device. Keep this window open and free browser storage.");}
    finally{syncing.current=false;setBusy(false);}
    setPending([...pending,receipt]);
    setCart([]);
    setMsg("Saved on this device · "+receipt.request_id.slice(0,8));
    void refresh();
  }
  return <>
    {(!online||pending.length>0||unreadable.length>0||cart.length>0||error) && <button onClick={()=>dialog.current?.showModal()}
      className="fixed bottom-20 right-3 z-20 rounded-full bg-amber-200 px-4 py-2 text-sm font-semibold text-amber-950 shadow-lg md:bottom-4 print:hidden">
      {online?"Counter":"Offline billing"} · {pending.length+unreadable.length} pending</button>}
    <dialog ref={dialog} className="m-auto max-h-[94dvh] w-[min(96vw,42rem)] space-y-3 overflow-auto rounded-xl p-4 text-sm backdrop:bg-slate-950/50">
      <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Quick counter · {online?"Online":"Offline"}</h2>
        <button className="btn-secondary" onClick={()=>dialog.current?.close()}>Close</button></div>
      <p>Paid walk-in bills at MRP. Keep this tab open during an outage. Receipts are stored on this device until synced. Final bill numbers and stock changes happen on the server.</p>
      {msg && <p role="status" className="text-emerald-800">{msg}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button className="btn-secondary" disabled={busy} onClick={refresh}>{busy?"Checking…":"Refresh stock & sync"} · {pending.length} pending</button>
      {migrationFailed && pending.length>0 && <p role="alert">An older receipt could not be encrypted. Reconnect to sync it or free storage and retry.</p>}
      {unreadable.map(id=><div key={id} role="alert" className="rounded-lg bg-red-50 p-3">
        Receipt {id.slice(0,8)} could not be opened. Billing is paused. Reconnect and retry before reconciling this sale with the owner.
        <button disabled={busy} className="block min-h-12 underline" onClick={()=>{
          if(confirm("Only remove after reconciling this sale. Permanently delete this unreadable receipt from this device?")){
            localStorage.removeItem(prefix+id);setCatalog([]);void refresh();
          }
        }}>Remove reconciled receipt</button>
      </div>)}
      {pending.map(r=><details className="rounded-lg bg-amber-50 p-2" key={r.request_id}>
        <summary>Pending {r.request_id.slice(0,8)} · {r.bill_date} · {r.payment_mode} · {rupees(r.received)}</summary>
        {r.lines.map(l=><p key={l.item_id}>{catalog.find(i=>i.id===l.item_id)?.description??"#"+l.item_id} · {l.qty} × {rupees(l.unit_price)}</p>)}
        <button className="text-red-700 underline" disabled={busy} onClick={()=>{
          if(confirm("Check Past Bills first. Remove this local receipt permanently? This will not reverse any synced bill.")){
            localStorage.removeItem(prefix+r.request_id);setPending(current=>current.filter(row=>row.request_id!==r.request_id));setError("");
            setCatalog([]);
            void refresh();
          }
        }}>Remove from device</button>
      </details>)}
      {catalog.length ? <Finder rows={catalog} pick={r=>adjust(r,1)}/> : <p>Connect once to load available parts.</p>}
      {cart.map(r=><div key={r.id} className="flex items-center justify-between gap-2 border-t py-2">
        <span>{r.brand} {r.description} · {rupees(r.mrp)}</span>
        <div className="flex items-center gap-2"><button className="btn-secondary" onClick={()=>adjust(r,-1)}>−</button>{r.qty}
          <button className="btn-secondary" onClick={()=>adjust(r,1)}>+</button></div></div>)}
      <div className="flex gap-2">
        <select aria-label="Paid by" className="input !w-auto" value={payment} onChange={e=>setPayment(e.target.value==="cash"?"cash":"upi")}><option value="cash">Cash</option><option value="upi">UPI</option></select>
        <button className="btn-primary flex-1" disabled={!cart.length||busy||!catalog.length||unreadable.length>0} onClick={save}>Save paid bill · {rupees(total)}</button>
      </div>
    </dialog>
  </>;
}

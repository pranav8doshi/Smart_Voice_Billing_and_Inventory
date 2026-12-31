"use client";
import { useEffect, useRef, useState } from "react";
import { findStock, latestRates, stockScanningEnabled, tool, type Stock, type Price } from "@/lib/shopTools";
import { dateTime, formatDate, rupees } from "@/lib/format";

type Detector = new () => { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> };
function Camera({ found, close }: { found: (value: string) => void; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    let stream: MediaStream | undefined;
    function stop() {
      stream?.getTracks().forEach(t => t.stop());
      clearTimeout(timer);
    }
    async function start() {
      const Scanner = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector;
      if (!Scanner) return setError("This browser cannot scan with the camera. Type a code or use a USB scanner.");
      const detector = new Scanner();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      if (stopped || !video.current) return stop();
      video.current.srcObject = stream;
      await video.current.play();
      async function read() {
        if (stopped || !video.current) return;
        try {
          const [match] = await detector.detect(video.current);
          if (stopped) return;
          if (match?.rawValue) { stop(); found(match.rawValue); return; }
          timer = setTimeout(read, 220);
        } catch { stop(); setError("Camera scanning unavailable. Enter the code manually."); }
      }
      await read();
    }
    start().catch(() => { stop(); if (!stopped) setError("Allow camera access or enter a code manually."); });
    return () => { stopped = true; stop(); };
  }, [found]);
  return <div className="space-y-2">
    {error ? <p role="alert">{error}</p> : <video ref={video} muted playsInline className="max-h-52 w-full rounded-xl bg-black" />}
    <button className="btn-secondary" onClick={close}>Stop scanning</button>
  </div>;
}

export function Finder({ rows, pick }: {rows: Stock[]; pick: (s:Stock)=>void}) {
  const [q,setQ] = useState("");
  const [camera,setCamera] = useState(false);
  const [limit,setLimit] = useState(25);
  const matches = findStock(rows,q);
  const scanning = stockScanningEnabled();
  function choose(item: Stock) { setQ(""); setCamera(false); pick(item); }
  return <div className="space-y-2">
    <div className="flex gap-2">
      <input className="input min-w-0 flex-1" aria-label="Find stock" value={q} placeholder={scanning?"Barcode, part, model or rack":"Part, model or rack"}
        onChange={e=>{setQ(e.target.value); setLimit(25);}}
        onKeyDown={e=>{if(e.key==="Enter" && matches.length===1) {e.preventDefault(); choose(matches[0]);}}} />
      {scanning && <button className="btn-secondary" onClick={()=>setCamera(!camera)}>Camera</button>}
    </div>
    {scanning && camera && <Camera close={()=>setCamera(false)} found={value=>{setCamera(false); setQ(value);}} />}
    <div className="max-h-72 divide-y divide-slate-100 overflow-auto">
      {!matches.length && <p className="py-3 text-slate-600">No match. Try a different part name or model.</p>}
      {matches.slice(0,limit).map(r=><button key={r.id} className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-emerald-50" onClick={()=>choose(r)}>
        <span><b>{r.brand} · {r.description}</b><small className="block text-slate-500">{[r.part_number,r.vehicle_models?.join(", "),r.rack_location && "Rack "+r.rack_location,scanning && r.barcode].filter(Boolean).join(" · ")}</small></span>
        <span className="shrink-0 text-right">{rupees(r.mrp)}<small className="block">{r.qty} left</small></span>
      </button>)}
      {matches.length>limit && <button className="btn-secondary w-full" onClick={()=>setLimit(limit+25)}>More results</button>}
    </div>
  </div>;
}

export function StockFinder({ owner=false, pick }: {owner?:boolean; pick?:(s:Stock)=>void}) {
  const [open,setOpen] = useState(false);
  if (!stockScanningEnabled()) return null;
  return <>
    <button className="btn-secondary !min-h-9 text-sm" onClick={()=>setOpen(true)}>{pick ? "Scan / find by rack" : owner ? "History, racks & barcodes" : "Find rack / barcode"}</button>
    {open && <FinderDialog owner={owner} pick={pick} close={()=>setOpen(false)} />}
  </>;
}

function FinderDialog({ owner,pick,close }: {owner:boolean; pick?: (s:Stock)=>void;close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rows,setRows] = useState<Stock[]>();
  const [error,setError]=useState("");
  const [item,setItem]=useState<Stock>();
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    tool<Stock[]>("catalog").then(setRows).catch(e=>setError(e.message));
    return ()=>el.close();
  },[]);
  return <dialog ref={ref} onCancel={close} className="m-auto max-h-[90dvh] w-[min(94vw,42rem)] space-y-3 overflow-y-auto rounded-2xl p-4 text-sm text-slate-900 backdrop:bg-slate-950/50">
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold">{item ? item.brand+" · "+item.description : "Find stock"}</h2>
      <button className="btn-secondary" onClick={close}>Close</button></div>
    {error ? <p role="alert">{error}</p> : !rows ? <p>Loading…</p> :
      owner && item ? <ItemDetails key={item.id} item={item} back={()=>setItem(undefined)} saved={next=>{
        setRows(current=>current?.map(r=>r.id===next.id?next:r));
        setItem(current=>current?.id===next.id?next:current);
      }}/> : <>
        {item && <p role="status">Rack {item.rack_location || "unassigned"} · {item.qty} left</p>}
        <Finder rows={rows} pick={r=>{if(pick){pick(r);close();} else setItem(r);}}/>
      </>}
  </dialog>;
}

type History = {prices: Price[];movements:{at:string;reason:string;delta:number;ref:string;actor:string;note:string}[]};
function ItemDetails({item,back,saved}:{item:Stock;back:()=>void;saved:(r:Stock)=>void}) {
  const [code,setCode]=useState(item.barcode??"");
  const [rack,setRack]=useState(item.rack_location??"");
  const [data,setData]=useState<History>();
  const [msg,setMsg]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{tool<History>("item",{id:item.id}).then(setData).catch(e=>setMsg(e.message));},[item.id]);
  async function save() {
    setBusy(true);
    try {
      await tool("label",{id:item.id,rack,code});
      saved({...item,barcode:code.trim(),rack_location:rack.trim()});
      setMsg("Saved. Refresh any open stock sheets before editing the rack.");
    } catch(e){setMsg(String(e).includes("duplicate")?"Barcode already assigned.":"Could not save. Check the connection and retry.");}
    finally {setBusy(false);}
  }
  return <>
    <button className="underline" disabled={busy} onClick={back}>← Find another part</button>
    <fieldset disabled={busy} className="grid grid-cols-2 gap-2">
      <label>Rack / shelf<input className="input" maxLength={80} value={rack} onChange={e=>setRack(e.target.value)}/></label>
      <label>Barcode<input className="input" maxLength={96} value={code} onChange={e=>setCode(e.target.value)}/></label>
    </fieldset>
    <button className="btn-primary" disabled={busy} onClick={save}>Save rack and barcode</button>
    {msg && <p role="status">{msg}</p>}
    {data && <>
      <h3 className="font-semibold">Latest unit rates · lowest first</h3>
      {latestRates(data.prices).map(p=><div className="flex justify-between" key={p.supplier}><span>{p.supplier} · {formatDate(p.day)}</span><b>{rupees(p.rate!)}</b></div>)}
      {!latestRates(data.prices).length && <p>No known purchase rates.</p>}
      <details><summary>Purchase history ({data.prices.length})</summary>
        {data.prices.map((p,i)=><p className="border-b py-2" key={i}>{formatDate(p.day)} · {p.supplier} #{p.invoice} · {p.qty} × {p.rate==null?"Unknown":rupees(p.rate)}</p>)}</details>
      <h3 className="font-semibold">Stock movements · {item.qty} on hand</h3>
      {!data.movements.length && <p>No recorded movements.</p>}
      {data.movements.map((m,i)=><div className="flex justify-between border-b py-2" key={i}>
        <span>{m.reason} {m.ref && "#"+m.ref} · {m.actor||"System"}<small className="block">{dateTime(m.at)} {m.note}</small></span>
        <b className={m.delta>0?"text-emerald-700":"text-red-700"}>{m.delta>0?"+":""}{m.delta}</b>
      </div>)}
    </>}
  </>;
}

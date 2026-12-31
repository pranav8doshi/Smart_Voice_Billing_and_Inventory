"use client";
import { DashboardRows } from "./DashboardRows";
import { useEffect,useState } from "react";

import { dateTime,formatDate,isoDate,rupees } from "@/lib/format";
import { net,orderQty,tool,type Flow,type Plan } from "@/lib/shopTools";

export function ShopReports(){
  const [section,setSection]=useState("");
  return <section className="card space-y-3 lg:col-span-2">
    <div className="flex flex-wrap gap-2">{["Daily closing","Reorder planner","Stock ageing"].map(s=>
      <button className={section===s?"btn-primary":"btn-secondary"} aria-expanded={section===s} key={s}
        onClick={()=>setSection(section===s?"":s)}>{s}</button>)}</div>
    {section==="Daily closing"?<Closing/>:section && <Planning ageing={section==="Stock ageing"}/>}
  </section>;
}

function Closing(){
  const [day,setDay]=useState(()=>isoDate(formatDate(new Date())));
  const [opening,setOpening]=useState("");
  const [actual,setActual]=useState("");
  const [rows,setRows]=useState<Flow[]>();
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    let alive=true;
    tool<Flow[]>("closing",{day}).then(d=>{if(alive)setRows(d);}).catch(e=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[day,reload]);
  const cash=rows?.find(r=>r.method==="Cash");
  const expected=Number(opening)+(cash?net(cash):0);
  return <div className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" className="input !w-auto" aria-label="Closing date" value={day} onChange={e=>{setDay(e.target.value);setRows(undefined);setActual("");setOpening("");setError("");}}/>
      <button className="btn-secondary" onClick={()=>{setError("");setRows(undefined);setReload(n=>n+1);}}>Refresh</button>
    </div>
    {error ? <p role="alert">{error}</p> : !rows ? "Loading…" : <>
      <p><b>{rows.reduce((n,r)=>n+r.bills,0)} bills · {rupees(rows.reduce((n,r)=>n+r.sales,0))} sales</b></p>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-right [&_td]:p-2 [&_th]:p-2">
        <thead><tr>{["Method","Bill sales","Received on bills","Collections","Supplier payments","Net in"].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(r=><tr className="border-t" key={r.method}><td>{r.method==="Unassigned"?"Credit bills":r.method}</td>
          {[r.sales,r.receipts,r.collections,r.payouts,net(r)].map((v,i)=><td key={i}>{rupees(v)}</td>)}</tr>)}</tbody>
      </table></div>
      <p className="text-xs text-slate-600">Uses the bill date and separate payments recorded that day in India. Receipts on credit bills have no recorded method and are excluded from counted cash. Include any other cash adjustments in the opening figure.</p>
      <div className="grid grid-cols-2 gap-2">
        <label>Opening cash ₹<input className="input" type="number" step=".01" value={opening} onChange={e=>setOpening(e.target.value)}/></label>
        <label>Counted cash ₹<input className="input" type="number" step=".01" value={actual} onChange={e=>setActual(e.target.value)}/></label>
      </div>
      <p className="rounded-lg bg-emerald-50 p-3 font-semibold">Expected cash {rupees(expected)} {actual!=="" && " · Difference "+rupees(Number(actual)-expected)}</p>
    </>}
  </div>;
}

function Planning({ageing}:{ageing:boolean}){
  const [rows,setRows]=useState<Plan[]>();
  const [err,setErr]=useState("");
  const [days,setDays]=useState(30);
  const [age,setAge]=useState(90);
  useEffect(()=>{tool<Plan[]>("planning").then(setRows).catch(e=>setErr(e.message));},[]);
  if(!rows) return <p>{err||"Loading…"}</p>;
  const list=ageing ? rows.filter(r=>r.qty>0&&r.age>=age).sort((a,b)=>b.age-a.age)
    : rows.filter(r=>orderQty(r,days)>0).sort((a,b)=>orderQty(b,days)-orderQty(a,days));
  return <div className="space-y-2 text-sm">
    <label>{ageing?"Days without a sale":"Target days of stock"}{" "}
      <select className="input !w-auto" value={ageing?age:days} onChange={e=>(ageing?setAge:setDays)(Number(e.target.value))}>
        {(ageing?[30,60,90,180,365]:[7,14,30,45,60]).map(n=><option key={n}>{n}</option>)}
      </select>
    </label>
    <p className="text-slate-600">{ageing?"Age starts at the last sale or item creation if never sold.":"Based on 30 days of sales, rounded up to at least your minimum level, less stock on hand."}</p>
    <p className="font-semibold">{list.length} parts · {ageing?"Stock cost":"Estimated order cost"} {rupees(list.reduce((v,r)=>v+(r.cost??0)*(ageing?r.qty:orderQty(r,days)),0))} {list.some(r=>r.cost==null)&&" (excludes unknown costs)"}</p>
    <DashboardRows key={ageing ? "age"+age : "days"+days} rows={list}>{visible => (
      <div className="divide-y">{visible.map(r=><div key={r.id} className="flex items-center justify-between gap-3 py-2">
        <div>{r.name} {r.part}<small className="block">{r.rack&&"Rack "+r.rack+" · "}{r.qty} left · {ageing?(r.last?"Last sold "+dateTime(r.last):"Never sold"):r.sold+" sold in 30 days"}</small></div>
        <b className="shrink-0 text-emerald-800">{ageing?r.age+" days":"Order "+orderQty(r,days)}</b>
      </div>)}</div>
    )}</DashboardRows>
  </div>;
}

type Snapshot=Record<string,string|number|null>;
type Report={events:{id:number;at_time:string;actor:string;kind:string;before_row:Snapshot|null;after_row:Snapshot|null}[];
  lines:{name:string;qty:number;cost:number|null;estimated:boolean;sale:number}[]|null};
const labels:Record<string,string>={bill_no:"Bill",bill_date:"Date",customer_name:"Customer",customer_phone:"Phone",customer_address:"Address",payment_mode:"Payment",received:"Received",total:"Total",pkg_fwd:"Packing",round_off:"Round off",scheme:"Scheme",description:"Part",part_number:"Part no.",model_text:"Model",qty:"Qty",mrp:"MRP",discount_pct:"Discount %",unit_price:"Unit price",line_total:"Amount"};

export function BillReport({id,total}:{id:number;total:number}){
  const [data,setData]=useState<Report>();
  const [err,setErr]=useState("");
  const lines=data?.lines??[];
  const cost=lines.reduce((n,l)=>n+Math.round((l.cost??0)*100)*l.qty,0)/100;
  return <details className="card mt-2 text-sm" onToggle={e=>{
    if(e.currentTarget.open&&!data) tool<Report>("bill",{id}).then(setData).catch(e=>setErr(e.message));
  }}>
    <summary className="cursor-pointer font-semibold text-emerald-800">Profit &amp; edit history</summary>
    {!data ? <p>{err||"Loading…"}</p> : <>
      <h3 className="mt-3 font-bold">{lines.some(l=>l.estimated)?"Estimated gross profit":"Gross profit"} · {!lines.length||lines.some(l=>l.cost==null)?"Missing cost data":rupees(total-cost)}</h3>
      <p className="text-xs text-slate-500">Bill total less item costs, before overhead. * Uses current cost where no cost was saved at sale.</p>
      {lines.map((l,i)=><div key={i} className="flex justify-between gap-3 border-b py-2"><span>{l.name} × {l.qty}</span><span>Cost {l.cost==null?"unknown":rupees(l.cost*l.qty)+(l.estimated?"*":"")} · Sale {rupees(l.sale)}</span></div>)}
      <h3 className="mt-4 font-bold">Changes since tracking began</h3>
      {!data.events.length && <p>No recorded edits.</p>}
      {data.events.map(e=><div key={e.id} className="border-b py-2">
        <b>{e.kind} · {e.actor}</b> · {dateTime(e.at_time)}
        <p>{e.after_row?.description??e.before_row?.description}</p>
        {Object.entries(labels).filter(([k])=>e.before_row?.[k]!==e.after_row?.[k] && (e.before_row?.[k]!=null||e.after_row?.[k]!=null)).map(([k,v])=>
          <div key={k}>{v} {e.before_row?.[k]??"—"} → {e.after_row?.[k]??"—"}</div>)}
      </div>)}
    </>}
  </details>;
}

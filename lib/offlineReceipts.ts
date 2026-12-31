type Line={item_id:number;qty:number;unit_price:number;source:"manual"};
export type Receipt={request_id:string;operator:string;bill_date:string;payment_mode:"cash"|"upi";received:number;lines:Line[]};

export async function importReceiptKey(user:string, value:string) {
  if(typeof value!=="string" || !value.startsWith(user+":")) throw new Error("Account changed");
  const hex=value.slice(user.length+1);
  if(!/^[0-9a-f]{64}$/.test(hex))throw new Error("Missing receipt key");
  const raw=Uint8Array.from(hex.match(/../g)!,s=>parseInt(s,16));
  return crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
}

const encode=(bytes:Uint8Array)=>btoa(Array.from(bytes,n=>String.fromCharCode(n)).join(""));
const decode=(value:string)=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));

export async function protectReceipt(key:CryptoKey,slot:string,receipt:Receipt){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(slot)},
    key,new TextEncoder().encode(JSON.stringify(receipt)));
  return JSON.stringify({version:1,iv:encode(iv),ciphertext:encode(new Uint8Array(data))});
}

export async function readPending(key:CryptoKey,user:string,storage:Pick<Storage,"getItem"|"setItem">):Promise<Receipt[]>{
  const prefix="shop-receipt:"+user+":";
  const result:Receipt[]=[];
  for(const slot of Object.keys(storage).filter(k=>k.startsWith(prefix)).sort()){
    const raw=storage.getItem(slot);
    if(raw===null)continue;
    const record=JSON.parse(raw);
    let receipt:Receipt;
    if(record.version===1){
      const bytes=await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(record.iv),
        additionalData:new TextEncoder().encode(slot)},key,decode(record.ciphertext));
      receipt=JSON.parse(new TextDecoder().decode(bytes));
    }else{
      receipt=record;
    }
    if(receipt.operator!==user || prefix+receipt.request_id!==slot || !Array.isArray(receipt.lines))
      throw new Error("Receipt does not match this account");
    // Replace legacy plaintext only after encryption succeeds, and never revive a synced row.
    if(record.version===undefined){
      const protectedValue=await protectReceipt(key,slot,receipt);
      if(storage.getItem(slot)===raw)storage.setItem(slot,protectedValue);
    }
    result.push(receipt);
  }
  return result;
}

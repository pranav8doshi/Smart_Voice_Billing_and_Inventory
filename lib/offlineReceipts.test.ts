import { expect,it } from "vitest";
import { importReceiptKey,protectReceipt,readPending,type Receipt } from "./offlineReceipts";

it("migrates plaintext once, survives reload, rejects account swaps and keeps damaged data",async()=>{
  const receipt:Receipt={operator:"a",request_id:"pending",bill_date:"2026-12-31",payment_mode:"upi",received:123,
    lines:[{item_id:123,qty:1,unit_price:123,source:"manual"}]};
  const slot="shop-receipt:a:pending";
  const storage={ [slot]:JSON.stringify(receipt),
    getItem(name:string){return name===slot?this[slot]:null;},
    setItem(name:string,value:string){if(name===slot)this[slot]=value;}
  };
  const material="a:"+"12".repeat(32);
  const key=await importReceiptKey("a",material);
  expect(key.extractable).toBe(false);
  expect((await readPending(key,"a",{...storage,setItem(){throw new Error("full");}}))).toMatchObject({receipts:[receipt],migrationFailed:true});
  expect((await readPending(key,"a",storage)).receipts).toEqual([receipt]);
  expect(storage[slot]).not.toContain("unit_price");
  expect(storage[slot]).not.toEqual(await protectReceipt(key,slot,receipt));
  expect((await readPending(await importReceiptKey("a",material),"a",storage)).receipts).toEqual([receipt]);
  const mixed={...storage,["shop-receipt:a:broken"]:"invalid",getItem(name:string){return name===slot?storage[slot]:"invalid";}};
  expect(await readPending(key,"a",mixed)).toMatchObject({receipts:[receipt],unreadable:["broken"]});
  await expect(importReceiptKey("b",material)).rejects.toThrow();
  const wrongKey=await importReceiptKey("b","b:"+"34".repeat(32));
  expect((await readPending(wrongKey,"a",storage)).unreadable).toEqual(["pending"]);
  storage[slot]=await protectReceipt(key,slot+"-different",receipt);
  expect((await readPending(key,"a",storage)).unreadable).toEqual(["pending"]);
  expect(storage[slot]).toBeTruthy();
});

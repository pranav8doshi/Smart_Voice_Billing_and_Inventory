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
  expect(await readPending(key,"a",storage)).toEqual([receipt]);
  expect(storage[slot]).not.toContain("unit_price");
  expect(storage[slot]).not.toEqual(await protectReceipt(key,slot,receipt));
  expect(await readPending(await importReceiptKey("a",material),"a",storage)).toEqual([receipt]);
  await expect(importReceiptKey("b",material)).rejects.toThrow();
  const wrongKey=await importReceiptKey("b","b:"+"34".repeat(32));
  await expect(readPending(wrongKey,"a",storage)).rejects.toThrow();
  storage[slot]=await protectReceipt(key,slot+"-different",receipt);
  await expect(readPending(key,"a",storage)).rejects.toThrow();
  expect(storage[slot]).toBeTruthy();
});

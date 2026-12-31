// Runs the real migration on an in-process Postgres (PGlite) with stubbed Supabase auth/storage,
// then exercises the RPCs end-to-end: import → stock-in → bill → alias learning → dashboard.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readSupplierPdf } from "@/lib/inventory/supplierPdf";
import { purchaseRow, resolvePurchaseLines } from "@/lib/matching/purchase";

const OWNER = "00000000-0000-0000-0000-000000000001";
const STAFF = "00000000-0000-0000-0000-000000000002";
const STRANGER = "00000000-0000-0000-0000-000000000003";

const SUPABASE_STUBS = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz,created_at timestamptz default now(),user_agent text);
create table auth.mfa_factors(user_id uuid, factor_type text, status text);
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
`;

let db: PGlite;

async function as(user: string | null) {
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({session_id:user,aal:user===OWNER?"aal2":"aal1"})]);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user ?? ""]);
}

beforeAll(async () => {
  db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(SUPABASE_STUBS);
  const dir = path.join(__dirname, "../supabase/migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  await db.query(`insert into auth.users (id, email) values ($1, 'owner@shop.test')`, [OWNER]);
  await db.query(`insert into auth.users (id, email, raw_app_meta_data) values ($1, 'staff@shop.test', '{"shop_role":"staff"}')`, [STAFF]);
  await db.query(`insert into auth.users (id, email) values ($1, 'stranger@example.com')`, [STRANGER]);
  await db.exec("insert into auth.sessions(id,user_id) select id,id from auth.users");
  await db.query("insert into auth.mfa_factors values ($1,'totp','verified')",[OWNER]);
  await db.exec(`
    insert into public.items (id, brand, brand_norm, vehicle_models, description, description_norm, category, mrp, cost_price, qty, min_qty)
    values (18, 'Hero', 'hero', '{ALL}', 'Front And Rear Wheel Bearing', 'front and rear wheel bearing', 'bearing', 105, 84, 0, 2),
           (22, 'Hero', 'hero', '{ALL}', 'Petrol Pipe', 'petrol pipe', 'fuel', 17, 17, 0, 2),
           (30, 'Lumax', 'lumax', '{HF}', 'Head Light Assembly', 'head light assembly', 'lighting', 500, 342.55, 0, 1);
  `);
}, 60_000);

describe("migration + RPCs", () => {
  it("keeps MFA enforced until a verified owner opts out and removes the factor",async()=>{
    await db.exec("begin");
    try{
      await as(OWNER);
      await db.exec("set local role authenticated; select public.set_mfa_preference(true); reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({session_id:OWNER,aal:"aal1"})]);
      expect((await db.query("select public.is_owner() ok")).rows).toEqual([{ok:false}]);
      await db.exec("delete from auth.mfa_factors");
      expect((await db.query("select public.is_owner() ok")).rows).toEqual([{ok:true}]);
      await expect(db.exec("select public.set_mfa_preference(true)")).rejects.toThrow(/Verify authenticator/);
    }finally{await db.exec("rollback");}
  });
  it("isolates receipt keys and security alerts, denying shop access before owner setup", async () => {
    await db.exec("begin");
    try {
      await as(OWNER);
      await db.exec("set local role authenticated");
      const key = async () => (await db.query<{k:string}>("select public.receipt_key() k")).rows[0].k;
      const original = await key();
      expect(original.startsWith(OWNER+":")).toBe(true);
      expect(original.split(":")[1]).toMatch(/^[a-f0-9]{64}$/);
      expect(await key()).toBe(original);
      expect((await db.query("select * from public.security_feed()")).rows.length).toBeGreaterThan(0);
      await as(STAFF);
      expect(await key()).not.toBe(original);
      expect((await db.query("select * from public.security_feed()")).rows).toHaveLength(0);
      await db.exec("reset role; delete from auth.mfa_factors; set local role authenticated");
      await as(OWNER);
      expect((await db.query("select public.owner_setup_needed() setup,public.is_member() member,public.is_owner() admin")).rows)
        .toEqual([{setup:true,member:false,admin:false}]);
      expect((await db.query("select * from public.profiles")).rows).toHaveLength(0);
      await expect(key()).rejects.toThrow(/Login required/);
    } finally { await db.exec("rollback"); }
  });
  it("rejects a damaged archive during the scheduled readback", async () => {
    await db.exec("begin");
    try {
      await db.exec("select private.backup_shop(); select private.restore_drill(); update private.shop_archives set row_count=row_count+1");
      await expect(db.exec("select private.restore_drill()")).rejects.toThrow(/counts differ/);
    } finally { await db.exec("rollback"); }
  });
  it("records sensitive account changes and limits without exposing the vault or restore job", async () => {
    await db.exec("begin");
    try {
      await as(OWNER);
      await db.query("update public.profiles set disabled=true where user_id=$1",[STAFF]);
      await db.query("select public.take_shop_quota($1,'confirm_owner',10)",[OWNER]);
      await db.exec("set local role authenticated");
      const events=await db.query<{event:string}>("select event from public.security_feed()");
      expect(events.rows.map(row=>row.event)).toEqual(expect.arrayContaining(["Login disabled","Owner password check limit reached"]));
      await db.exec("reset role");
      for(const role of ["anon","authenticated","service_role"]){
        const result=await db.query(`select has_table_privilege($1,'receipt_vault.keys','SELECT') keys,
          has_table_privilege($1,'private.security_events','UPDATE') mutable,
          has_function_privilege($1,'private.restore_drill()','EXECUTE') restore`,[role]);
        expect(result.rows).toEqual([{keys:false,mutable:false,restore:false}]);
      }
      await db.exec("set local role anon");
      await expect(db.query("select public.receipt_key()")).rejects.toThrow(/permission denied/);
    } finally {await db.exec("rollback");}
  });
  it("shares operation quotas across requests, without extending the wait on rejection", async () => {
    await db.exec("begin");
    try {
      const take = async (actor: string, operation: string, units = 1) =>
        (await db.query<{ wait_s: number }>("select public.take_shop_quota($1,$2,$3) wait_s", [actor, operation, units])).rows[0].wait_s;
      for (let n = 0; n < 10; n++) expect(await take(OWNER, "confirm_owner")).toBe(0);
      expect(await take(OWNER, "confirm_owner")).toBeGreaterThan(0);
      expect(await take(OWNER, "bill_scan", 6)).toBe(0);
      expect(await take(OWNER, "bill_scan", 19)).toBeGreaterThan(0);
      expect(await take(OWNER, "bill_scan", 18)).toBe(0);
      expect(await take(STAFF, "recording")).toBe(0);
      await db.exec("update private.request_windows set started=now()-interval '6 minutes'");
      expect(await take(OWNER, "confirm_owner")).toBe(0);
      await db.exec("set local role authenticated");
      await expect(take(OWNER, "confirm_owner")).rejects.toThrow(/permission denied/);
    } finally { await db.exec("rollback"); }
  });

  it("revokes old sessions on promotion and requires a fresh login even after role reversal", async () => {
    await db.exec("begin");
    try {
      await as(STAFF);
      await db.query("update public.profiles set role='owner' where user_id=$1", [STAFF]);
      await db.exec("set local role authenticated");
      expect((await db.query("select public.is_owner() allowed")).rows).toEqual([{allowed:false}]);
      expect((await db.query("select user_id from public.profiles")).rows).toHaveLength(0);
      await db.exec("reset role");
      await db.query("update private.access_cutoffs set changed_at=clock_timestamp()-interval '1 second' where member_id=$1", [STAFF]);
      await db.query("update auth.sessions set created_at=clock_timestamp() where user_id=$1", [STAFF]);
      expect((await db.query("select public.is_owner() allowed")).rows).toEqual([{allowed:false}]);
      await db.query("insert into auth.mfa_factors values ($1,'totp','verified')",[STAFF]);
      await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({session_id:STAFF,aal:"aal2"})]);
      expect((await db.query("select public.is_owner() allowed")).rows).toEqual([{allowed:true}]);
      await db.query("update public.profiles set role='staff' where user_id=$1", [STAFF]);
      expect((await db.query("select public.is_member() allowed")).rows).toEqual([{allowed:false}]);
    } finally { await db.exec("rollback"); }
  });

  it("round-trips shop tables and protects archives from browser roles", async () => {
    await db.exec("begin");
    try {
      await as(OWNER);
      await db.exec("select private.backup_shop(); select private.backup_shop()");
      const backup = (await db.query("select snapshot->'public.items' as items from private.shop_archives")).rows;
      expect(backup).toHaveLength(1);
      expect(backup[0]).toMatchObject({items:expect.arrayContaining([expect.objectContaining({id:18,brand:"Hero"})])});
      await db.exec("set local role authenticated");
      expect((await db.query("select public.backup_status() is not null as ok")).rows).toEqual([{ok:true}]);
      await as(STAFF);
      expect((await db.query("select public.backup_status() is null as hidden")).rows).toEqual([{hidden:true}]);
      expect((await db.query("select to_regprocedure('public.export_shop_archive()') is null as removed")).rows).toEqual([{removed:true}]);
      await expect(db.query("select * from private.shop_archives")).rejects.toThrow(/permission/);
    } finally { await db.exec("rollback"); }
  });
  it("syncs offline sales once, records original costs, and restricts reports to owners", async () => {
    await db.exec("begin");
    try {
      const report = async (task:string,args:object={}) => (await db.query<{r:unknown}>("select public.shop_tools($1,$2::jsonb) r",[task,JSON.stringify(args)])).rows[0].r;
      await as(OWNER);
      await db.query("select public.change_stock(18, 8, 'purchase')");
      await report("label",{id:18,rack:"A-23",code:"00157"});
      await as(STAFF);
      expect(await report("catalog")).toContainEqual(expect.objectContaining({id:18,rack_location:"A-23",barcode:"00157"}));
      const sale = () => db.query<{id:number}>("select public.sync_receipt($1::jsonb) id",[JSON.stringify({
        operator:STAFF,request_id:OWNER,received:210,payment_mode:"cash",bill_date:"2026-12-30",
        lines:[{item_id:18,qty:2,unit_price:105,source:"manual"}]
      })]);
      const id=(await sale()).rows[0].id;
      expect((await sale()).rows[0].id).toBe(id);
      await as(OWNER);
      expect(await report("closing",{day:"2026-12-30"})).toContainEqual(expect.objectContaining({method:"Cash",receipts:210,bills:1}));
      expect(await report("planning")).toContainEqual(expect.objectContaining({id:18,qty:6,sold:2}));
      expect(await report("item",{id:18})).toMatchObject({movements:expect.arrayContaining([expect.objectContaining({delta:-2})])});
      await db.query("update public.items set cost_price=90 where id=18");
      await db.query("update public.bill_items set qty=1,line_total=105 where bill_id=$1",[id]);
      expect(await report("bill",{id})).toMatchObject({lines:[{cost:84,estimated:false}],events:expect.arrayContaining([expect.objectContaining({kind:"Changed"})])});
      await db.query("insert into public.purchases(supplier_name,supplier_norm,invoice_no,source,total) values ('Parts Co','parts co','AB / 100','manual',0)");
      expect(await report("duplicate",{supplier:"Parts Co",number:"ab-100"})).toMatchObject({number:"AB / 100"});
      await as(STAFF);
      await expect(report("bill",{id})).rejects.toThrow(/Owner only/);
    } finally { await db.exec("rollback"); }
  });
  it("restricts role changes to the server and commits the audit with the change", async () => {
    await db.exec("begin");
    try {
      const fn = "public.change_shop_role(uuid,uuid,text)";
      for (const role of ["anon", "authenticated", "service_role"]) {
        const access = await db.query("select has_function_privilege($1,$2,'execute') as allowed", [role, fn]);
        expect(access.rows).toEqual([{ allowed: role === "service_role" }]);
      }
      const change = () => db.query("select public.change_shop_role($1,$2,'owner') as changed", [OWNER, STAFF]);
      expect((await change()).rows).toEqual([{ changed: true }]);
      expect((await change()).rows).toEqual([{ changed: false }]);
      expect((await db.query("select changed_by, user_id, old_role, new_role from public.role_changes")).rows)
        .toEqual([{ changed_by: OWNER, user_id: STAFF, old_role: "staff", new_role: "owner" }]);
      await db.exec("savepoint audit_check; alter table public.role_changes add constraint test_block check (new_role <> 'staff')");
      await expect(db.query("select public.change_shop_role($1,$2,'staff')", [OWNER, STAFF])).rejects.toThrow(/test_block/);
      await db.exec("rollback to audit_check");
      expect((await db.query("select role from public.profiles where user_id=$1", [STAFF])).rows).toEqual([{ role: "owner" }]);
    } finally {
      await db.exec("rollback");
    }
  });

  it("limits devices to the current owner and requires a verified second factor after enrollment", async () => {
    await as(OWNER);
    await db.exec("begin");
    try {
      expect((await db.query("select current_device from public.my_devices()")).rows).toEqual([{ current_device: true }]);
      await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({session_id:OWNER,aal:"aal1"})]);
      expect((await db.query("select public.is_member(),public.is_owner()")).rows).toEqual([{ is_member: false, is_owner: false }]);
      expect((await db.query("select * from public.my_devices()")).rows).toHaveLength(0);
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ session_id: OWNER, aal: "aal2" })]);
      expect((await db.query("select public.is_owner()")).rows).toEqual([{ is_owner: true }]);
      await as(STAFF);
      expect((await db.query("select current_device from public.my_devices()")).rows).toEqual([{current_device:true}]);
      await as(STRANGER);
      expect((await db.query("select * from public.my_devices()")).rows).toHaveLength(0);
    } finally {
      await db.exec("rollback");
    }
  });

  it("keeps broad table and sequence permissions out of client roles", async () => {
    const access = await db.query(`select has_table_privilege('authenticated','public.bills','TRUNCATE') as truncate_bill,
      has_table_privilege('anon','public.purchases','SELECT') as anonymous_read,
      has_sequence_privilege('authenticated','public.bills_id_seq','UPDATE') as change_sequence,
      has_sequence_privilege('authenticated','public.customers_id_seq','USAGE') as add_customer`);
    expect(access.rows).toEqual([{ truncate_bill:false, anonymous_read:false, change_sequence:false, add_customer:true }]);
  });

  it("self sign-up after the owner exists gets no access", async () => {
    await as(STRANGER);
    await expect(db.query(`select public.submit_bill('{"payment_mode":"cash","lines":[{"item_id":18,"qty":1}]}')`))
      .rejects.toThrow(/not authorized/);
  });

  it("first signup is owner, owner-created account is staff", async () => {
    const r = await db.query<{ role: string }>(`select role from public.profiles order by role`);
    expect(r.rows.map((x) => x.role)).toEqual(["owner", "staff"]);
  });

  it("only owner can change stock; stock cannot go negative", async () => {
    await as(STAFF);
    await expect(db.query(`select public.change_stock(18, 5, 'purchase')`)).rejects.toThrow(/owner only/);
    await as(OWNER);
    await db.query(`select public.change_stock(18, 5, 'purchase')`);
    await db.query(`select public.change_stock(22, 3, 'purchase')`);
    await expect(db.query(`select public.change_stock(22, -10, 'adjust')`)).rejects.toThrow(/below 0/);
    const r = await db.query<{ qty: number }>(`select qty from public.items where id = 18`);
    expect(r.rows[0].qty).toBe(5);
  });

  it("search finds items by brand + part words in any order", async () => {
    await as(STAFF);
    const r = await db.query<{ id: number }>(`select id from public.search_items('petrol pipe hero', 5)`);
    expect(Number(r.rows[0].id)).toBe(22);
  });

  it("submit_bill writes bill, lines, stock movement and learns aliases", async () => {
    await as(STAFF);
    const payload = {
      payment_mode: "cash",
      lines: [
        { item_id: 18, qty: 2, unit_price: 105, source: "ai_correct", heard_text: "Hero wheel bearing", heard_key: "bearing hero wheel" },
        { item_id: 22, qty: 1, unit_price: 15, source: "ai_edited", heard_text: "petrol pipe", heard_key: "petrol pipe" },
      ],
      lost: [{ mention: "Lumax headlight HF", item_id: 30, reason: "out_of_stock" }],
    };
    const r = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`, [JSON.stringify(payload)]);
    const billId = Number(r.rows[0].submit_bill);
    const bill = await db.query<{ total: string }>(`select total from public.bills where id = $1`, [billId]);
    expect(Number(bill.rows[0].total)).toBe(227); // staff tried ₹15 for the petrol pipe; catalog ₹17 is used
    const stock = await db.query<{ id: number; qty: number }>(`select id, qty from public.items where id in (18,22) order by id`);
    expect(stock.rows.map((x) => x.qty)).toEqual([3, 2]);
    const al = await db.query<{ confirmations: number }>(`select confirmations from public.item_aliases where phrase_key = 'petrol pipe'`);
    expect(al.rows[0].confirmations).toBe(1);
    const lost = await db.query(`select * from public.lost_sales`);
    expect(lost.rows).toHaveLength(1);
  });

  it("rejects a bill when stock is insufficient (atomic, nothing written)", async () => {
    await as(STAFF);
    const before = await db.query<{ n: number }>(`select count(*)::int as n from public.bills`);
    await expect(
      db.query(`select public.submit_bill($1::jsonb)`, [
        JSON.stringify({ payment_mode: "upi", lines: [{ item_id: 18, qty: 1 }, { item_id: 30, qty: 1 }] }),
      ]),
    ).rejects.toThrow(/insufficient stock/);
    const after = await db.query<{ n: number }>(`select count(*)::int as n from public.bills`);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("credit bills need a customer", async () => {
    await as(STAFF);
    await expect(
      db.query(`select public.submit_bill($1::jsonb)`, [
        JSON.stringify({ payment_mode: "credit", lines: [{ item_id: 18, qty: 1 }] }),
      ]),
    ).rejects.toThrow(/customer/);
  });

  it("dashboard is owner-only and reports stock state", async () => {
    await as(STAFF);
    await expect(db.query(`select public.dashboard()`)).rejects.toThrow(/owner only/);
    await as(OWNER);
    const r = await db.query<{ dashboard: Record<string, unknown[]> & { today: { bills: number } } }>(
      `select public.dashboard(30, 5)`);
    const d = r.rows[0].dashboard;
    expect(d.today.bills).toBe(1);
    expect(d.daily).toHaveLength(60);
    expect(d.daily.at(-1)).toMatchObject({bills:1,sales: (d.today as {bills:number;total:number}).total});
    expect(d.daily[0]).toMatchObject({bills:0,sales:0,cash:0,upi:0,credit:0});
    expect(d.accounts).toMatchObject({due:expect.any(Number),advance:expect.any(Number)});
    expect((d.out_of_stock as { id: number }[]).map((x) => Number(x.id))).toContain(30);
    expect((d.top_movers as { id: number }[]).map((x) => Number(x.id))).toContain(18);
    expect(d.lost_sales).toHaveLength(1);
  });

  it("ai_accuracy runs", async () => {
    await as(OWNER);
    await db.query(`select * from public.ai_accuracy(30)`);
  });

  describe("as the real API roles (grants + RLS)", () => {
    async function asRole(role: "authenticated" | "anon", user: string | null) {
      await db.exec("reset role");
      await as(user);
      await db.exec(`set role ${role}`);
    }
    afterAll(async () => {
      await db.exec("reset role");
    });

    it("staff can read item basics but not cost price", async () => {
      await asRole("authenticated", STAFF);
      const ok = await db.query(`select id, description, mrp, qty from public.items`);
      expect(ok.rows.length).toBe(3);
      await expect(db.query(`select cost_price from public.items`)).rejects.toThrow(/permission denied/);
    });

    it("staff cannot write bills or stock directly, only via submit_bill", async () => {
      await asRole("authenticated", STAFF);
      await expect(db.query(`insert into public.bills (staff_id, payment_mode, total) values ($1, 'cash', 1)`, [STAFF]))
        .rejects.toThrow(/permission denied/);
      await expect(db.query(`update public.items set qty = 999 where id = 18`)).rejects.toThrow(/permission denied/);
      const r = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
        [JSON.stringify({ payment_mode: "upi", lines: [{ item_id: 18, qty: 1, source: "manual" }] })]);
      expect(Number(r.rows[0].submit_bill)).toBeGreaterThan(0);
    });

    it("staff sees only own bills; stock movements hidden from staff", async () => {
      await asRole("authenticated", STAFF);
      const mv = await db.query(`select * from public.stock_movements`);
      expect(mv.rows).toHaveLength(0);
      const bills = await db.query<{ staff_id: string }>(`select staff_id from public.bills`);
      expect(bills.rows.every((b) => b.staff_id === STAFF)).toBe(true);
    });

    it("owner can update min_qty; staff update changes nothing", async () => {
      await asRole("authenticated", STAFF);
      const s1 = await db.query(`update public.items set min_qty = 50 where id = 18`);
      expect(s1.affectedRows).toBe(0);
      await asRole("authenticated", OWNER);
      const s2 = await db.query(`update public.items set min_qty = 4 where id = 18`);
      expect(s2.affectedRows).toBe(1);
    });

    it("owner reads cost via owner_items(); staff cannot", async () => {
      await asRole("authenticated", OWNER);
      const r = await db.query<{ cost_price: string }>(`select cost_price from public.owner_items() where id = 18`);
      expect(Number(r.rows[0].cost_price)).toBe(84);
      await asRole("authenticated", STAFF);
      const r2 = await db.query(`select * from public.owner_items()`);
      expect(r2.rows).toHaveLength(0);
    });

    it("anon can read nothing and call nothing", async () => {
      await asRole("anon", null);
      await expect(db.query(`select id from public.items`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select public.search_items('hero', 5)`)).rejects.toThrow(/permission denied/);
    });
  });
});

describe("bulk_update_stock", () => {
  it("staff cannot bulk edit", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(db.query(`select public.bulk_update_stock('[{"item_id":30,"set_qty":5}]'::jsonb)`))
      .rejects.toThrow(/owner only/);
    await db.exec("reset role");
  });

  it("owner sets counted qty, adds received qty, edits min/price — all logged, atomically", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.exec("set role authenticated");
    const before = await db.query<{ id: number; qty: number }>(`select id, qty from public.items where id in (22, 30) order by id`);
    const q22 = before.rows[0].qty;
    const r = await db.query<{ bulk_update_stock: number }>(`select public.bulk_update_stock($1::jsonb, 'stock count')`, [
      JSON.stringify([
        { item_id: 30, set_qty: 7, min_qty: 3 },
        { item_id: 22, add_qty: 4, mrp: 18 },
        { item_id: 18, min_qty: 4 }, // unchanged value → not counted
      ]),
    ]);
    expect(r.rows[0].bulk_update_stock).toBe(2);
    await db.exec("reset role");
    const after = await db.query<{ id: number; qty: number; min_qty: number; mrp: string }>(
      `select id, qty, min_qty, mrp from public.items where id in (22, 30) order by id`);
    expect(after.rows[0]).toMatchObject({ qty: q22 + 4 });
    expect(Number(after.rows[0].mrp)).toBe(18);
    expect(after.rows[1]).toMatchObject({ qty: 7, min_qty: 3 });
    const mv = await db.query<{ reason: string; delta: number }>(
      `select reason, delta from public.stock_movements where note = 'stock count' order by item_id`);
    expect(mv.rows).toEqual([{ reason: "purchase", delta: 4 }, { reason: "adjust", delta: 7 }]);
  });

  it("one bad row rolls back the whole save", async () => {
    await db.exec("reset role");
    await as(OWNER);
    const before = await db.query<{ qty: number }>(`select qty from public.items where id = 30`);
    await expect(db.query(`select public.bulk_update_stock($1::jsonb)`, [
      JSON.stringify([{ item_id: 30, set_qty: 99 }, { item_id: 22, set_qty: -1 }]),
    ])).rejects.toThrow(/negative/);
    const after = await db.query<{ qty: number }>(`select qty from public.items where id = 30`);
    expect(after.rows[0].qty).toBe(before.rows[0].qty);
  });
});

describe("owners and roles", () => {
  it("co-owners: a second owner is allowed, and the last owner can never be removed", async () => {
    await db.exec("reset role");
    // Only one owner → demoting/disabling/deleting them is blocked.
    await expect(db.query(`update public.profiles set role = 'staff' where user_id = $1`, [OWNER])).rejects.toThrow(/at least one owner/);
    await expect(db.query(`update public.profiles set disabled = true where user_id = $1`, [OWNER])).rejects.toThrow(/at least one owner/);
    await expect(db.query(`delete from public.profiles where user_id = $1`, [OWNER])).rejects.toThrow(/at least one owner/);
    // Promote staff to co-owner → now the first owner can be demoted, but then the remaining one is protected.
    await db.query(`update public.profiles set role = 'owner' where user_id = $1`, [STAFF]);
    await db.query(`update public.profiles set role = 'staff' where user_id = $1`, [OWNER]);
    await expect(db.query(`update public.profiles set role = 'staff' where user_id = $1`, [STAFF])).rejects.toThrow(/at least one owner/);
    // Restore the original roles for the following tests.
    await db.query(`update public.profiles set role = 'owner' where user_id = $1`, [OWNER]);
    await db.query(`update public.profiles set role = 'staff' where user_id = $1`, [STAFF]);
    await db.exec("update auth.sessions set created_at=clock_timestamp()+interval '1 millisecond'");
  });

  it("nobody can change roles from the app (not even the owner)", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.exec("set role authenticated");
    await expect(db.query(`update public.profiles set role = 'owner' where user_id = $1`, [STAFF]))
      .rejects.toThrow(/permission denied/);
    await as(STAFF);
    await expect(db.query(`update public.profiles set role = 'owner' where user_id = $1`, [STAFF]))
      .rejects.toThrow(/permission denied/);
    await db.exec("reset role");
  });

  it("extra accounts created outside the app get no profile", async () => {
    await db.exec("reset role");
    const extra = "00000000-0000-0000-0000-000000000009";
    await db.query(`insert into auth.users (id, email) values ($1, 'dashboard-extra@shop.test')`, [extra]);
    const r = await db.query(`select 1 from public.profiles where user_id = $1`, [extra]);
    expect(r.rows).toHaveLength(0);
  });
});

describe("price edits are owner-only", () => {
  it("stores exact owner discounts and rejects inconsistent prices atomically", async () => {
    await db.exec("reset role; begin");
    try {
      await as(OWNER);
      await db.query("select public.change_stock(18, 5, 'purchase')");
      const line = { item_id: 18, qty: 2, rate: 11, unit_price: 9.41, discount_pct: 14.5 };
      const submit = (price: number) => db.query<{ id: number }>("select public.submit_bill($1::jsonb) as id",
        [JSON.stringify({ payment_mode: "cash", lines: [{ ...line, unit_price: price }] })]);
      const bill = await submit(9.41);
      const result = await db.query("select discount_pct, line_total from public.bill_items where bill_id=$1", [bill.rows[0].id]);
      expect(result.rows).toEqual([{ discount_pct: "14.50", line_total: "18.82" }]);
      await expect(submit(9.40)).rejects.toThrow(/Discount does not match/);
    } finally {
      await db.exec("rollback");
    }
  });

  it("staff price override is ignored; owner override is used", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.query(`select public.change_stock(18, 5, 'purchase')`);

    await as(STAFF);
    await db.exec("set role authenticated");
    const s = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
      [JSON.stringify({ payment_mode: "cash", lines: [{ item_id: 18, qty: 1, unit_price: 1, discount_pct: 99 }] })]);
    await db.exec("reset role");
    const sLine = await db.query<{ unit_price: string; discount_pct: string | null }>(`select unit_price, discount_pct from public.bill_items where bill_id = $1`, [s.rows[0].submit_bill]);
    expect(sLine.rows[0].discount_pct).toBeNull();
    expect(Number(sLine.rows[0].unit_price)).toBe(105);

    await as(OWNER);
    await db.exec("set role authenticated");
    const o = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
      [JSON.stringify({ payment_mode: "cash", lines: [{ item_id: 18, qty: 1, unit_price: 99 }] })]);
    await db.exec("reset role");
    const oLine = await db.query<{ unit_price: string }>(`select unit_price from public.bill_items where bill_id = $1`, [o.rows[0].submit_bill]);
    expect(Number(oLine.rows[0].unit_price)).toBe(99);
  });

  it("staff cannot change catalog price or stock", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    // Prices change only through owner RPCs: a direct MRP update is refused outright.
    await expect(db.query(`update public.items set mrp = 1 where id = 18`)).rejects.toThrow(/permission denied/);
    await expect(db.query(`select public.change_stock(18, 1, 'purchase')`)).rejects.toThrow(/owner only/);
    await expect(db.query(`select public.bulk_update_stock('[{"item_id":18,"mrp":1}]'::jsonb)`)).rejects.toThrow(/owner only/);
    await db.exec("reset role");
  });
});

describe("owner admin (0006)", () => {
  it("owner creates a new item with all columns + opening stock; staff cannot", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(db.query(`select public.owner_save_item('{"brand":"X","description":"Y","mrp":1}'::jsonb)`))
      .rejects.toThrow(/owner only/);
    await as(OWNER);
    const r = await db.query<{ owner_save_item: number }>(`select public.owner_save_item($1::jsonb)`, [JSON.stringify({
      brand: "Minda", description: "Ignition Switch", part_number: "SW 15003", vehicle_models: ["HF", "SPL"],
      category: "electrical", mrp: 393, discount_pct: 30, cost_price: 275.1,
      min_qty: 1, rack_location: "B2", opening_qty: 6,
    })]);
    const id = Number(r.rows[0].owner_save_item);
    expect(id).toBeGreaterThan(30);
    await db.exec("reset role");
    const it = await db.query<{ qty: number; cost_price: string; vehicle_models: string[]; rack_location: string }>(
      `select qty, cost_price, vehicle_models, rack_location from public.items where id = $1`, [id]);
    expect(it.rows[0]).toMatchObject({ qty: 6, vehicle_models: ["HF", "SPL"], rack_location: "B2" });
    expect(Number(it.rows[0].cost_price)).toBe(275.1);
    const mv = await db.query(`select 1 from public.stock_movements where item_id = $1 and reason = 'purchase'`, [id]);
    expect(mv.rows).toHaveLength(1);
  });

  it("owner edits every column of an existing item (qty untouched)", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.exec("set role authenticated");
    await db.query(`select public.owner_save_item($1::jsonb)`, [JSON.stringify({
      id: 30, brand: "Lumax", description: "Head Light Assembly LED", vehicle_models: ["HF DELUXE"],
      mrp: 550, cost_price: 360, min_qty: 2, active: true, opening_qty: 99,
    })]);
    await db.exec("reset role");
    const it = await db.query<{ description: string; mrp: string; qty: number }>(
      `select description, mrp, qty from public.items where id = 30`);
    expect(it.rows[0].description).toBe("Head Light Assembly LED");
    expect(Number(it.rows[0].mrp)).toBe(550);
    expect(it.rows[0].qty).not.toBe(99); // opening_qty only applies to new items
  });

  it("a disabled staff member loses all access", async () => {
    await db.exec("reset role");
    await db.query(`update public.profiles set disabled = true where user_id = $1`, [STAFF]);
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(db.query(`select public.submit_bill('{"payment_mode":"cash","lines":[{"item_id":18,"qty":1}]}'::jsonb)`))
      .rejects.toThrow(/not authorized/);
    const items = await db.query(`select id from public.items`);
    expect(items.rows).toHaveLength(0);
    await db.exec("reset role");
    await db.query(`update public.profiles set disabled = false where user_id = $1`, [STAFF]);
    expect((await db.query("select public.is_member() allowed")).rows).toEqual([{allowed:false}]);
    await db.query("update auth.sessions set created_at=clock_timestamp()+interval '1 millisecond' where user_id=$1", [STAFF]);
  });
});

describe("supplier bills (0008)", () => {
  const bill = (extra: Record<string, unknown> = {}) => JSON.stringify({
    supplier_name: "  Shree  Auto Distributors ", invoice_no: "INV-101", invoice_date: "2026-12-01", bill_total: 1000,
    source: "scan", update_cost: true,
    lines: [
      { item_id: 22, qty: 10, rate: 15, supplier_code: "17681KWA940S", code_key: "17681kwa940s", source: "ai_correct" },
      { item_id: 30, qty: 2, rate: 330, source: "manual" },
    ],
    ...extra,
  });

  it("staff cannot record a purchase", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(db.query(`select public.record_purchase($1::jsonb)`, [bill()])).rejects.toThrow(/owner only/);
    await db.exec("reset role");
  });

  it("owner saves a bill: stock up, movements logged, cost updated, supplier code learned", async () => {
    await db.exec("reset role");
    const before = await db.query<{ id: number; qty: number }>(`select id, qty from public.items where id in (22, 30) order by id`);
    await as(OWNER);
    await db.exec("set role authenticated");
    const r = await db.query<{ record_purchase: number }>(`select public.record_purchase($1::jsonb)`, [bill()]);
    const pid = Number(r.rows[0].record_purchase);
    await db.exec("reset role");
    const after = await db.query<{ id: number; qty: number; cost_price: string }>(
      `select id, qty, cost_price from public.items where id in (22, 30) order by id`);
    expect(after.rows[0].qty).toBe(before.rows[0].qty + 10);
    expect(after.rows[1].qty).toBe(before.rows[1].qty + 2);
    expect(Number(after.rows[0].cost_price)).toBe(15);
    expect(Number(after.rows[1].cost_price)).toBe(330);
    const p = await db.query<{ total: string; supplier_norm: string }>(`select total, supplier_norm from public.purchases where id = $1`, [pid]);
    expect(Number(p.rows[0].total)).toBe(810);
    expect(p.rows[0].supplier_norm).toBe("shree auto distributors");
    const mv = await db.query(`select 1 from public.stock_movements where ref_id = $1`, [`P${pid}`]);
    expect(mv.rows).toHaveLength(2);
    const codes = await db.query(`select item_id from public.supplier_item_codes where code_key = '17681kwa940s'`);
    expect(codes.rows).toHaveLength(1);
  });

  it("refuses duplicate invoices even with the old duplicate override", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await expect(db.query(`select public.record_purchase($1::jsonb)`, [bill({ supplier_name: "shree auto distributors", invoice_no: "inv-101" })]))
      .rejects.toThrow(/DUPLICATE/);
    await expect(db.query(`select public.record_purchase($1::jsonb)`, [bill({ allow_duplicate: true, update_cost: false })]))
      .rejects.toThrow(/DUPLICATE/);
  });
});

describe("excel import (0009)", () => {
  it("owner applies create / update / add atomically; staff cannot", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(db.query(`select public.apply_item_changes('[]'::jsonb)`)).rejects.toThrow(/owner only/);

    await as(OWNER);
    const before = await db.query<{ id: number; qty: number }>(`select id, qty from public.items where id in (18, 22) order by id`);
    const r = await db.query<{ apply_item_changes: { created: number; updated: number; added: number } }>(
      `select public.apply_item_changes($1::jsonb, 'stock file')`, [JSON.stringify([
        { op: "create", fields: { brand: "NGK", description: "Spark Plug", part_number: "CR7HSA", mrp: 120, cost_price: 80, vehicle_models: ["ALL"] }, qty: 12 },
        { op: "update", id: 18, fields: { mrp: 110, rack_location: "A1" }, set_qty: 9 },
        { op: "add", id: 22, add_qty: 5 },
      ])]);
    expect(r.rows[0].apply_item_changes).toEqual({ created: 1, updated: 1, added: 1 });
    await db.exec("reset role");
    const it18 = await db.query<{ qty: number; mrp: string; rack_location: string; description: string }>(
      `select qty, mrp, rack_location, description from public.items where id = 18`);
    expect(it18.rows[0]).toMatchObject({ qty: 9, rack_location: "A1", description: "Front And Rear Wheel Bearing" });
    expect(Number(it18.rows[0].mrp)).toBe(110);
    const it22 = await db.query<{ qty: number }>(`select qty from public.items where id = 22`);
    expect(it22.rows[0].qty).toBe(before.rows[1].qty + 5);
    const ngk = await db.query<{ qty: number }>(`select qty from public.items where part_number = 'CR7HSA'`);
    expect(ngk.rows[0].qty).toBe(12);
    const mv = await db.query<{ reason: string }>(`select reason from public.stock_movements where note like 'stock file%' order by id`);
    expect(mv.rows.map((m) => m.reason).sort()).toEqual(["adjust", "purchase", "purchase"]);
  });

  it("one bad row rolls back the whole file", async () => {
    await db.exec("reset role");
    await as(OWNER);
    const before = await db.query<{ qty: number }>(`select qty from public.items where id = 22`);
    await expect(db.query(`select public.apply_item_changes($1::jsonb)`, [JSON.stringify([
      { op: "add", id: 22, add_qty: 3 },
      { op: "create", fields: { brand: "X", description: "No price" }, qty: 1 },
    ])])).rejects.toThrow(/needs an MRP/);
    const after = await db.query<{ qty: number }>(`select qty from public.items where id = 22`);
    expect(after.rows[0].qty).toBe(before.rows[0].qty);
  });
});

describe("customer permissions", () => {
  it("lets staff maintain contact details but reserves balance changes and deletion for owners", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    try {
      await expect(db.query("insert into customers(name, phone, balance) values ('Test', '9611111111', -50)"))
        .rejects.toThrow(/Only owners/);
      const created = await db.query<{ id: number }>(
        "insert into customers(name, phone) values ('Test', '9611111111') returning id");
      const params = [created.rows[0].id];
      await as(OWNER);
      await db.query("update customers set balance = 350 where id = $1", params);
      await as(STAFF);
      await expect(db.query("update customers set balance = 0 where id = $1", params)).rejects.toThrow(/Only owners/);
      expect((await db.query("delete from customers where id = $1 returning id", params)).rows).toEqual([]);
      expect((await db.query("update customers set address = 'Shop' where id = $1 returning balance", params)).rows)
        .toEqual([{ balance: "350.00" }]);
      await as(OWNER);
      expect((await db.query("delete from customers where id = $1 returning id", params)).rows).toEqual(created.rows);
      await db.query("insert into customers(name, phone, balance) values ('Owner entry', '9611111112', -50)");
    } finally {
      await db.exec("reset role");
    }
  });
});

describe("bill print + customer balance (0010)", () => {
  const bill = (extra: Record<string, unknown>) => db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
    [JSON.stringify({ lines: [{ item_id: 18, qty: 1 }], ...extra })]).then((r) => Number(r.rows[0].submit_bill));
  const get = (id: number) => db.query<Record<string, string | null>>(
    `select customer_address, items_total, pkg_fwd, scheme, total, previous_balance, received, balance_after from public.bills where id = $1`, [id])
    .then((r) => Object.fromEntries(Object.entries(r.rows[0]).map(([k, v]) => [k, v == null || k === "customer_address" ? v : Number(v)])));

  beforeAll(async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.query(`select public.change_stock(18, 20, 'purchase')`);
    await db.query(`update public.items set mrp = 100 where id = 18`);
  });

  it("credit bill: address saved, nothing received, balance carried to the next bill", async () => {
    await as(STAFF);
    await db.exec("set role authenticated");
    const b1 = await bill({ payment_mode: "credit", customer_name: "Ramesh", customer_phone: "98765 43210", customer_address: " Barshi " });
    await db.exec("reset role");
    expect(await get(b1)).toMatchObject({ customer_address: "Barshi", items_total: 100, total: 100, previous_balance: 0, received: 0, balance_after: 100 });

    // Same phone written differently → same customer. Cash bill: pays this bill in full, old 100 still due.
    await as(STAFF);
    await db.exec("set role authenticated");
    const b2 = await bill({ payment_mode: "cash", customer_name: "ramesh", customer_phone: "+91-9876543210" });
    await db.exec("reset role");
    expect(await get(b2)).toMatchObject({ previous_balance: 100, total: 100, received: 100, balance_after: 100 });

    // Pays the old balance too: received 200 → balance 0.
    await as(STAFF);
    await db.exec("set role authenticated");
    const b3 = await bill({ payment_mode: "upi", customer_name: "Ramesh", customer_phone: "9876543210", received: 200 });
    const bal = await db.query<{ customer_balance: string }>(`select public.customer_balance('Ramesh', '9876543210')`);
    await db.exec("reset role");
    expect(await get(b3)).toMatchObject({ previous_balance: 100, received: 200, balance_after: 0 });
    expect(Number(bal.rows[0].customer_balance)).toBe(0);
  });

  it("matches both customer fields and carries partial payments and advances forward", async () => {
    await as(STAFF);
    await db.exec("set role authenticated");
    const customer = { payment_mode: "cash", customer_name: "Ajay Singh", customer_phone: "9898989898" };
    const first = await bill({ ...customer, received: 40 });
    const before = await db.query("select qty from items where id = 18");
    for (const customer_name of ["Ajay", ""]) {
      await expect(bill({ ...customer, customer_name })).rejects.toThrow(/Name does not match/);
    }
    for (const received of [-1, 2.555]) {
      await expect(bill({ ...customer, received })).rejects.toThrow(/Invalid amount received/);
    }
    await expect(bill({ payment_mode: "cash", received: 120 })).rejects.toThrow(/customer name and mobile/);
    expect((await db.query("select qty from items where id = 18")).rows).toEqual(before.rows);
    const lookup = await db.query("select customer_balance('AJAY  Singh','9898989898') as matched, customer_balance('Ajay','9898989898') as wrong");
    expect(lookup.rows[0]).toEqual({ matched: "60.00", wrong: "0" });
    const second = await bill({ ...customer, customer_name: " ajay  SINGH ", received: 200 });
    const third = await bill({ ...customer, payment_mode: "credit" });
    await db.exec("reset role");
    expect(await get(first)).toMatchObject({ received: 40, balance_after: 60 });
    expect(await get(second)).toMatchObject({ previous_balance: 60, balance_after: -40 });
    expect(await get(third)).toMatchObject({ previous_balance: -40, balance_after: 60 });
  });

  it("Pkg.&Fwd. and Scheme count only for the owner", async () => {
    await as(STAFF);
    await db.exec("set role authenticated");
    const s = await bill({ payment_mode: "cash", pkg_fwd: 50, scheme: 30 });
    await as(OWNER);
    const o = await bill({ payment_mode: "cash", pkg_fwd: 9, scheme: 20 });
    await db.exec("reset role");
    expect(await get(s)).toMatchObject({ pkg_fwd: 0, scheme: 0, total: 100 });
    expect(await get(o)).toMatchObject({ items_total: 100, pkg_fwd: 9, scheme: 20, total: 89, received: 89 });
  });

  it("an unpaid amount needs a customer name and mobile", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(bill({ payment_mode: "cash", received: 10 })).rejects.toThrow(/customer name and mobile/);
    await db.exec("reset role");
  });
});

describe("owner-typed previous balance and line rate (0010)", () => {
  it("owner can set previous balance and rate; staff values are ignored", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.exec("set role authenticated");
    const o = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`, [JSON.stringify({
      payment_mode: "credit", customer_name: "Old Udhaar Customer", customer_phone: "9123456789", previous_balance: 500,
      lines: [{ item_id: 18, qty: 2, rate: 150, unit_price: 120 }],
    })]);
    await as(STAFF);
    const s = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`, [JSON.stringify({
      payment_mode: "credit", customer_name: "Old Udhaar Customer", customer_phone: "9123456789", previous_balance: 0,
      lines: [{ item_id: 18, qty: 1, rate: 1, unit_price: 1 }],
    })]);
    await db.exec("reset role");
    const ob = await db.query<{ previous_balance: string; total: string; balance_after: string }>(
      `select previous_balance, total, balance_after from public.bills where id = $1`, [o.rows[0].submit_bill]);
    expect(ob.rows[0]).toMatchObject({ previous_balance: "500.00", total: "240.00", balance_after: "740.00" });
    const oi = await db.query<{ mrp: string; unit_price: string }>(`select mrp, unit_price from public.bill_items where bill_id = $1`, [o.rows[0].submit_bill]);
    expect(oi.rows[0]).toMatchObject({ mrp: "150.00", unit_price: "120.00" });
    // Staff: balance carried (740); catalog MRP (100) is both the price and the rate.
    const sb = await db.query<{ previous_balance: string; balance_after: string }>(
      `select previous_balance, balance_after from public.bills where id = $1`, [s.rows[0].submit_bill]);
    expect(sb.rows[0]).toMatchObject({ previous_balance: "740.00", balance_after: "840.00" });
    const si = await db.query<{ mrp: string; unit_price: string }>(`select mrp, unit_price from public.bill_items where bill_id = $1`, [s.rows[0].submit_bill]);
    expect(si.rows[0]).toMatchObject({ mrp: "100.00", unit_price: "100.00" });
  });
});

describe("bill number + date (0010)", () => {
  const make = (extra: Record<string, unknown>) => db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
    [JSON.stringify({ payment_mode: "cash", lines: [{ item_id: 18, qty: 1 }], ...extra })]).then((r) => Number(r.rows[0].submit_bill));
  const row = (id: number) => db.query<{ bill_no: string; bill_date: string }>(
    `select bill_no::text, bill_date::text from public.bills where id = $1`, [id]).then((r) => r.rows[0]);

  it("counts up automatically, accepts a typed number and date, refuses a used number", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    const next = await db.query<{ next_bill_no: string }>(`select public.next_bill_no()`);
    const a = await make({});
    expect((await row(a)).bill_no).toBe(String(next.rows[0].next_bill_no));
    const b = await make({ bill_no: 5000, bill_date: "2026-12-01" });
    expect(await row(b)).toEqual({ bill_no: "5000", bill_date: "2026-12-01" });
    const c = await make({});
    expect((await row(c)).bill_no).toBe("5001");
    await expect(make({ bill_no: 5000 })).rejects.toThrow(/already used/);
    await db.exec("reset role");
  });
});

describe("round off (0011)", () => {
  it("adds the round off to the bill; staff limited to ±1 rupee", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.query(`update public.items set mrp = 100.23, qty = qty + 5 where id = 18`);
    await as(STAFF);
    await db.exec("set role authenticated");
    const r = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
      [JSON.stringify({ payment_mode: "cash", round_off: -0.23, lines: [{ item_id: 18, qty: 1 }] })]);
    await expect(db.query(`select public.submit_bill($1::jsonb)`,
      [JSON.stringify({ payment_mode: "cash", round_off: -5, lines: [{ item_id: 18, qty: 1 }] })])).rejects.toThrow(/at most 1 rupee/);
    await db.exec("reset role");
    const b = await db.query<{ total: string; round_off: string; received: string; balance_after: string }>(
      `select total, round_off, received, balance_after from public.bills where id = $1`, [r.rows[0].submit_bill]);
    expect(b.rows[0]).toMatchObject({ total: "100.00", round_off: "-0.23", received: "100.00", balance_after: "0.00" });
    await db.query(`update public.items set mrp = 100 where id = 18`);
  });
});

describe("MRP only (0012)", () => {
  it("customer / mechanic price columns are gone, backed up, and MRP is required", async () => {
    await db.exec("reset role");
    const cols = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'items'`);
    const names = cols.rows.map((r) => r.column_name);
    expect(names).not.toContain("customer_price");
    expect(names).not.toContain("mechanic_price");
    await expect(db.query(`insert into public.items (brand, brand_norm, description, description_norm) values ('X','x','Y','y')`))
      .rejects.toThrow(/null value in column "mrp"/);
    await as(OWNER);
    await expect(db.query(`select public.owner_save_item('{"brand":"X","description":"No MRP"}'::jsonb)`)).rejects.toThrow(/MRP is required/);
  });

  it("bills charge MRP", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.query(`update public.items set mrp = 150, qty = qty + 1 where id = 18`);
    await as(STAFF);
    await db.exec("set role authenticated");
    const r = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
      [JSON.stringify({ payment_mode: "cash", lines: [{ item_id: 18, qty: 1, unit_price: 1 }] })]);
    await db.exec("reset role");
    const li = await db.query<{ unit_price: string }>(`select unit_price from public.bill_items where bill_id = $1`, [r.rows[0].submit_bill]);
    expect(Number(li.rows[0].unit_price)).toBe(150);
  });
});

it("can index every substring branch of customer and bill searches", async () => {
  await db.exec("reset role");
  const indexes = await db.query<{ tablename: string; indexdef: string }>(
    "select tablename, indexdef from pg_indexes where schemaname = 'public' and indexdef like '%gin_trgm_ops%'");
  for (const [table, column] of [
    ["customers", "name"], ["customers", "phone"], ["customers", "customer_key"], ["customers", "address"],
    ["bills", "customer_name"], ["bills", "customer_phone"], ["items", "search_text"],
  ]) {
    expect(indexes.rows.some(r => r.tablename === table && r.indexdef.includes("(" + column + " ")), column).toBe(true);
  }
});

describe("required mobile numbers", () => {
  it.each([null, "12345", "12345678901", "abc9876543210"])("blocks invalid profile phone %s", async phone => {
    await db.exec("reset role");
    await expect(db.query("insert into customers(name,phone) values ('Invalid', $1)", [phone])).rejects.toThrow(/10-digit/);
  });

  it("normalizes profile phones and prevents duplicate keys or clearing an existing number", async () => {
    await db.exec("reset role");
    const saved = await db.query("insert into customers(name,phone) values ('Meera', '+91 90909-09090') returning phone, customer_key");
    expect(saved.rows[0]).toEqual({ phone: "9090909090", customer_key: "p:9090909090" });
    await expect(db.query("insert into customers(name,phone) values ('Meera', '9090909090')")).rejects.toThrow(/duplicate/);
    await expect(db.query("update customers set phone = null where phone = '9090909090'")).rejects.toThrow(/10-digit/);
  });

  it.each([["credit", ""], ["cash", "1234"], ["upi", "98765432100"]])("rejects invalid %s checkout before stock changes", async (payment_mode, customer_phone) => {
    await db.exec("reset role");
    await as(STAFF);
    const before = await db.query("select qty from items where id = 18");
    await expect(db.query("select submit_bill($1::jsonb)", [JSON.stringify({
      payment_mode, customer_name: "Test", customer_phone, lines: [{ item_id: 18, qty: 1 }],
    })])).rejects.toThrow(/10-digit/);
    expect((await db.query("select qty from items where id = 18")).rows).toEqual(before.rows);
  });
});

it("prevents out-of-range discounts and negative cost prices in direct catalog writes", async () => {
  await db.exec("reset role");
  await expect(db.query("update items set discount_pct=101 where id=18")).rejects.toThrow(/discount/);
  await expect(db.query("update items set cost_price=-1 where id=18")).rejects.toThrow(/cost/);
});

it("uses the same customer key for local digits before reading the outstanding balance", async () => {
  const key = await db.query<{ k: string }>("select customer_key('Ravi', $1) k", ["\u096f\u096e76543210"]);
  expect(key.rows[0].k).toBe("p:9876543210");
});

it.each(["cash", "upi"])("still supports anonymous %s checkout", async payment_mode => {
  await db.exec("reset role");
  await as(STAFF);
  await db.query("update items set qty = 2 where id = 18");
  const result = await db.query<{ id: number }>("select submit_bill($1::jsonb) id", [
    JSON.stringify({ payment_mode, lines: [{ item_id: 18, qty: 1 }] }),
  ]);
  const bill = await db.query("select customer_id, customer_phone from bills where id=$1", [result.rows[0].id]);
  expect(bill.rows[0]).toEqual({ customer_id: null, customer_phone: null });
});

describe("supplier bill corrections", () => {
  const create = async (payload: object) => {
    const saved = await db.query<{ id: number }>("select record_purchase($1::jsonb, true) as id", [JSON.stringify(payload)]);
    return saved.rows[0].id;
  };
  const revise = (id: number, revision: number, payload: object, cancel = false) =>
    db.query("select revise_purchase($1, $2, $3::jsonb, $4)", [id, revision, JSON.stringify(payload), cancel]);
  const part = async (pn: string) => (await db.query<{ id: number; qty: number; mrp: number; cost: number }>(
    "select id, qty, mrp::float, cost_price::float as cost from items where part_number=$1", [pn])).rows[0];
  const row = { part_number: "ED-101", description: "Clutch cable", qty: 4, rate: 75, mrp: 100, discount_pct: 25,
    source: "ai_correct", supplier_code: "ED-101", code_key: "pn:ed101" };
  const bill = { supplier_name: "Correction test", invoice_no: "A", update_cost: true, source: "scan",
    file_paths: ["2026-12-01/original.pdf"], lines: [row, { ...row, qty: 6 }] };

  it("permanently deletes a sold product while preserving editable documents and stock history", async () => {
    await db.exec("reset role; begin");
    try {
      await as(OWNER);
      const purchase = await create(bill);
      const item = await part(row.part_number);
      await db.exec("set local role authenticated");
      const sale = (await db.query<{id:number}>("select submit_bill($1::jsonb) id",
        [JSON.stringify({payment_mode:"cash",lines:[{item_id:item.id,qty:2}]})])).rows[0].id;
      const info = (await db.query<{brand:string;description:string}>("select brand,description from items where id=$1",[item.id])).rows[0];
      const remove = (qty:number) => db.query("select delete_stock_item($1,$2,$3,$4,$5)",
        [item.id,qty,info.description,info.brand,row.part_number]);
      await as(STAFF);
      await db.exec("savepoint wrong_role");
      await expect(remove(8)).rejects.toThrow(/owner only/i);
      await db.exec("rollback to wrong_role");
      await as(OWNER);
      await db.exec("savepoint wrong_qty");
      await expect(remove(9)).rejects.toThrow(/changed/);
      await db.exec("rollback to wrong_qty");
      await remove(8);
      const catalog = () => db.query("select id from owner_items() where part_number=$1",[row.part_number]);
      expect((await catalog()).rows).toEqual([]);
      const sold = (await db.query<{id:number;item_id:number|null;qty:number}>(
        "select id,item_id,qty from bill_items where bill_id=$1",[sale])).rows[0];
      expect(sold).toMatchObject({item_id:null,qty:2});
      await db.query("select revise_bill($1,1,$2::jsonb,180,$3::jsonb)",[sale,
        JSON.stringify([{...sold,price:90,mrp:100,discount_pct:10,description:"Lever"}]),
        JSON.stringify({bill_no:7654333,bill_date:"2026-12-25",payment_mode:"cash",pkg_fwd:0,scheme:0,round_off:0})]);
      const history = (await db.query("select id as history_id from purchase_items where purchase_id=$1 and item_id is null",[purchase])).rows;
      expect(history).toHaveLength(2);
      await revise(purchase,1,{...bill,lines:history,original_line_count:2});
      expect((await db.query("select total::float from purchases where id=$1",[purchase])).rows).toEqual([{total:750}]);
      await revise(purchase,2,{},true);
      await db.query("select delete_bills($1::bigint[])",[[sale]]);
      expect((await catalog()).rows).toEqual([]);
      expect((await db.query("select delta from stock_movements where deleted_item_id=$1",[item.id])).rows.length).toBeGreaterThan(0);
    } finally { await db.exec("rollback; reset role"); }
  });

  it("nets repeated lines, protects revisions and originals, and reverses the corrected quantities once", async () => {
    await db.exec("reset role");
    await as(OWNER);
    const id = await create(bill);
    const item = await part(row.part_number);
    const edits = { ...bill, invoice_date: "2026-12-12", file_paths: [], bill_total: 650, supplier_name: "Correct name",
      lines: [{ ...row, item_id: item.id, qty: 8, mrp: 110, rate: 80, discount_pct: 27.27 }] };
    await db.exec("set role authenticated");
    await as(STAFF);
    await expect(revise(id, 0, edits)).rejects.toThrow(/owner only/);
    await expect(revise(id, 0, {}, true)).rejects.toThrow(/owner only/);
    await as(OWNER);
    await expect(revise(id, 0, { ...edits, original_line_count: 1 })).rejects.toThrow(/Incomplete bill/);
    await revise(id, 0, edits);
    await expect(revise(id, 0, {}, true)).rejects.toThrow(/bill changed/);
    expect((await db.query("select revision, total::float, bill_total::float, file_paths, source from purchases where id=$1", [id])).rows)
      .toEqual([{ revision: 1, total: 640, bill_total: 650, file_paths: bill.file_paths, source: "scan" }]);
    expect((await db.query("select supplier_norm, confirmations from supplier_item_codes where item_id=$1", [item.id])).rows)
      .toEqual([{ supplier_norm: "correct name", confirmations: 1 }]);
    await as(STAFF);
    expect((await db.query("select * from purchase_revisions where purchase_id=$1", [id])).rows).toEqual([]);
    await as(OWNER);
    await expect(db.query("delete from purchase_revisions where purchase_id=$1", [id])).rejects.toThrow(/permission denied/);
    await db.exec("reset role");
    expect(await part(row.part_number)).toMatchObject({ qty: 8, mrp: 110, cost: 80 });
    await revise(id, 1, {}, true);
    await expect(revise(id, 2, {}, true)).rejects.toThrow(/already been cancelled/);
    await expect(revise(id, 2, edits)).rejects.toThrow(/already been cancelled/);
    expect(await part(row.part_number)).toMatchObject({ qty: 0, mrp: 110, cost: 80 });
    expect((await db.query("select delta from stock_movements where ref_id=$1 order by id", [`P${id}`])).rows)
      .toEqual([{ delta: 4 }, { delta: 6 }, { delta: -2 }, { delta: -8 }]);
    expect((await db.query("select * from supplier_item_codes where item_id=$1", [item.id])).rows).toEqual([]);
    expect((await db.query(`select action, changed_by, previous_bill->>'supplier_name' supplier,
      jsonb_array_length(previous_bill->'purchase_items') lines from purchase_revisions where purchase_id=$1 order by revision`, [id])).rows)
      .toEqual([{ action: "edit", changed_by: OWNER, supplier: bill.supplier_name, lines: 2 },
        { action: "cancel", changed_by: OWNER, supplier: edits.supplier_name, lines: 1 }]);
    await create(edits); // Cancelled invoices can be received again.
  });

  it("allows a net reduction after sales, rolls back underflow and prevents older bills changing newer prices", async () => {
    await db.exec("reset role");
    await as(OWNER);
    const line = { part_number: "ED-102", description: "Switch", qty: 10, mrp: 90, rate: 60 };
    const initial = { ...bill, invoice_no: "B", lines: [line] };
    const id = await create(initial);
    const item = await part(line.part_number);
    await db.query("update items set qty=2 where id=$1", [item.id]);
    const corrected = { ...line, item_id: item.id, qty: 8 };
    await revise(id, 0, { ...initial, lines: [corrected] });
    expect((await part(line.part_number)).qty).toBe(0);
    await expect(revise(id, 1, {}, true)).rejects.toThrow(/Only 0 in stock/);
    await expect(revise(id, 1, { ...initial, lines: [{ ...line, part_number: "ED-103" }] })).rejects.toThrow(/Only 0 in stock/);
    expect(await part("ED-103")).toBeUndefined();
    await create({ ...initial, invoice_no: "C", lines: [{ ...corrected, mrp: 180, rate: 120, qty: 1 }] });
    await expect(revise(id, 1, { ...initial, invoice_no: "c", lines: [corrected] })).rejects.toThrow(/DUPLICATE/);
    await revise(id, 1, { ...initial, lines: [{ ...corrected, qty: 9, mrp: 105, rate: 75 }] });
    expect(await part(line.part_number)).toMatchObject({ qty: 2, mrp: 180, cost: 120 });
    expect((await db.query("select revision, cancelled_at from purchases where id=$1", [id])).rows)
      .toEqual([{ revision: 2, cancelled_at: null }]);
  });

  it("moves stock to a replacement, creates new parts, and leaves later manual prices intact", async () => {
    await db.exec("reset role");
    await as(OWNER);
    const line = { part_number: "ED-104", description: "Lever", qty: 2, mrp: 80, rate: 50 };
    const initial = { supplier_name: "Repair", update_cost: true, lines: [line] };
    const id = await create(initial);
    const item = await part(line.part_number);
    await db.query("update items set mrp=101, cost_price=71 where id=$1", [item.id]);
    await revise(id, 0, { ...initial, lines: [{ ...line, item_id: item.id, mrp: 99, rate: 66 }] });
    expect(await part(line.part_number)).toMatchObject({ qty: 2, mrp: 101, cost: 71 });
    await create({ ...initial, lines: [{ ...line, part_number: "ED-106" }] });
    const replacement = await part("ED-106");
    await revise(id, 1, { ...initial, lines: [{ item_id: replacement.id, qty: 2 },
      { ...line, part_number: "ED-105", description: "New lever" }] });
    expect((await part(line.part_number)).qty).toBe(0);
    expect((await part("ED-106")).qty).toBe(replacement.qty + 2);
    expect(await part("ED-105")).toMatchObject({ qty: 2, mrp: 80, cost: 50 });
  });
});

it("deletes only complete owner selections, reverses stock and net dues once and reserves bill numbers", async () => {
  await db.exec("reset role; begin");
  try {
    await as(OWNER);
    await db.exec("update items set qty = 20 where id = 18; set local role authenticated");
    const checkout = async (received: number, bill_no?: number) => {
      const result = await db.query<{ id: number }>("select submit_bill($1::jsonb) as id", [JSON.stringify({
        payment_mode: "cash", customer_name: "Sample Buyer", customer_phone: "9887712345",
        lines: [{ item_id: 18, qty: 2, unit_price: 50 }], received, bill_no,
      })]);
      return result.rows[0].id;
    };
    const keep = await checkout(10);
    const ids = [await checkout(20), await checkout(140)];
    const next = async () => Number((await db.query<{ n: number }>("select next_bill_no() n")).rows[0].n);
    const number = await next();
    const remove = (values: number[]) => db.query("select delete_bills($1::bigint[]) n", [values]);
    const reject = async (run: () => Promise<unknown>, message: RegExp) => {
      await db.exec("savepoint attempt");
      await expect(run()).rejects.toThrow(message);
      await db.exec("rollback to attempt");
    };
    await as(STAFF);
    await reject(() => remove(ids), /Owner only/);
    await as(OWNER);
    await reject(() => remove([keep, -1]), /Selection changed/);
    await reject(() => remove([keep, keep]), /Selection changed/);
    expect((await remove(ids)).rows).toEqual([{ n: 2 }]);
    await reject(() => remove(ids), /Selection changed/);
    expect((await db.query("select qty from items where id=18")).rows).toEqual([{ qty: 18 }]);
    expect((await db.query("select balance::float from customers where phone='9887712345'")).rows).toEqual([{ balance: 90 }]);
    expect((await db.query("select id from bills where customer_phone='9887712345'")).rows).toEqual([{ id: keep }]);
    expect(await next()).toBe(number);
    await reject(() => checkout(100, number - 1), /already used/);
    await checkout(100);
    expect(await next()).toBe(number + 1);
  } finally {
    await db.exec("rollback; reset role");
  }
});

it("edits the original sale and removes the customer without reversing stock or losing receipts", async () => {
  await db.exec("reset role; begin");
  try {
    await as(OWNER);
    await db.exec("update items set qty=20 where id in (18,22); set local role authenticated");
    const { id } = (await db.query<{id:number}>("select submit_bill($1::jsonb) id", [JSON.stringify({
      customer_name:"Edit Buyer",customer_phone:"9876500234",payment_mode:"cash",received:30,
      lines:[{item_id:18,qty:2,unit_price:50}],
    })])).rows[0];
    const sale = async () => (await db.query<{customer_id:number | null}>(
      "select total::float,received::float,customer_id,revision from bills where id=$1",[id])).rows[0];
    const customer = Number((await sale()).customer_id);
    const line = (await db.query<{id:number}>("select id from bill_items where bill_id=$1",[id])).rows[0].id;
    await db.query("select accounts('customer','pay',$1::bigint[],$2::jsonb)",[[customer],
      JSON.stringify({request:STRANGER,expected:70,amount:10,method:"Cash"})]);
    const stock = async () => (await db.query("select qty from items where id in (18,22) order by id")).rows;
    const edit = (revision:number, lines:unknown[]) =>
      db.query("select edit_bill($1,$2,$3::jsonb,30)",[id,revision,JSON.stringify(lines)]);
    const remove = () => db.query("select remove_customers($1::bigint[])",[[customer]]);
    const reject = async (run: () => Promise<unknown>, pattern:RegExp) => {
      await db.exec("savepoint attempt");
      await expect(run()).rejects.toThrow(pattern);
      await db.exec("rollback to attempt");
    };
    const original = {id:line,item_id:18,qty:1,price:999};
    const extra = {item_id:22,qty:2,price:15};
    const details = {bill_no:7654321,bill_date:"2026-12-25",payment_mode:"upi",customer_name:"Printed name",
      customer_phone:"9876500234",customer_address:"New address",pkg_fwd:5,scheme:3,round_off:-0.25};
    const revised = {...original,qty:2,description:"Edited",part_number:"X-1",mrp:80,discount_pct:25,price:60};
    const revise = (rows:unknown[], expected=0) => db.query("select revise_bill($1,$2,$3::jsonb,30,$4::jsonb)",
      [id,expected,JSON.stringify(rows),JSON.stringify(details)]);
    await as(STAFF);
    await reject(() => revise([revised]),/Owner only/);
    await reject(remove,/Owner only/);
    await reject(() => edit(0,[original]),/Owner only/);
    await as(OWNER);
    await reject(() => edit(0,[]),/Keep at least/);
    await db.exec("savepoint full_edit");
    await reject(() => revise([{...revised,price:75}]),/Invalid bill line/);
    await reject(() => revise([{...revised,discount_pct:110}]),/Invalid bill line/);
    await revise([revised]);
    expect(await stock()).toEqual([{qty:18},{qty:20}]);
    expect(await sale()).toMatchObject({total:121.75,received:30,revision:1});
    expect((await db.query("select balance::float from customers where id=$1",[customer])).rows).toEqual([{balance:81.75}]);
    expect((await db.query("select description,part_number,mrp::float,discount_pct::float,unit_price::float from bill_items where id=$1",[line])).rows)
      .toEqual([{description:"Edited",part_number:"X-1",mrp:80,discount_pct:25,unit_price:60}]);
    await reject(() => revise([revised]),/Bill changed/);
    await revise([revised,{...revised,...extra,mrp:20,id:null}],1);
    expect(await stock()).toEqual([{qty:18},{qty:18}]);
    expect(await sale()).toMatchObject({total:151.75,revision:2});
    await db.exec("rollback to full_edit");
    await reject(() => edit(0,[original,original]),/Invalid/);
    await reject(() => edit(0,[original,{...extra,qty:21}]),/Insufficient/);
    expect(await stock()).toEqual([{qty:18},{qty:20}]);
    await edit(0,[original,extra]);
    await reject(() => edit(0,[original]),/Bill changed/);
    expect(await stock()).toEqual([{qty:19},{qty:18}]);
    expect(await sale()).toMatchObject({total:80,received:30,revision:1});
    expect((await db.query("select balance::float from customers where id=$1",[customer])).rows).toEqual([{balance:40}]);
    await edit(1,[{...original,qty:3}]);
    expect(await stock()).toEqual([{qty:17},{qty:20}]);
    await remove();
    expect((await db.query("select id from customers where id=$1",[customer])).rows).toEqual([]);
    expect(await sale()).toMatchObject({total:150,received:30,customer_id:null});
    expect(await stock()).toEqual([{qty:17},{qty:20}]);
    await db.exec("reset role");
    expect((await db.query("select amount::float from private.account_payments where deleted_customer_id=$1",[customer])).rows)
      .toEqual([{amount:10}]);
  } finally { await db.exec("rollback; reset role"); }
});

it("prevents old stock clients from hiding a product", async () => {
  await db.exec("reset role; begin");
  try {
    await as(OWNER);
    await db.exec("set local role authenticated; savepoint before_retirement");
    await expect(db.query(`select apply_item_changes('[{"op":"update","id":18,"fields":{"active":false}}]')`))
      .rejects.toThrow(/stock_items_cannot_be_retired/);
    await db.exec("rollback to before_retirement");
    expect((await db.query("select id from items where id=18")).rows).toHaveLength(1);
  } finally { await db.exec("rollback; reset role"); }
});

it("protects checkout retries, stock counts and dashboard totals with the signed-in role", async () => {
  await db.exec("reset role; begin");
  try {
    await as(OWNER);
    await db.exec("update items set qty=20 where id=18; set local role authenticated");
    const payload = {request_id: OWNER, payment_mode:"cash", lines:[{item_id:18,qty:2}]};
    const submit = (p = payload) => db.query("select submit_bill($1::jsonb) id",[JSON.stringify(p)]);
    const first = await submit();
    expect((await submit()).rows).toEqual(first.rows);
    expect((await db.query("select qty from items where id=18")).rows).toEqual([{qty:18}]);
    const reject = async (run: () => Promise<unknown>, message: RegExp) => {
      await db.exec("savepoint before_attempt");
      await expect(run()).rejects.toThrow(message);
      await db.exec("rollback to before_attempt");
    };
    await reject(() => submit({...payload, lines:[{item_id:18,qty:3}]}),/already saved/);
    await reject(() => db.query(`select bulk_update_stock('[{"item_id":18,"set_qty":0,"expected_qty":20}]')`),/Stock changed/);
    await reject(() => db.query(`select apply_item_changes('[{"op":"update","fields":{},"id":18,"set_qty":0,"expected_qty":20}]')`),/Stock changed/);
    const dashboard = () => db.query("select dashboard()->'top_movers' sales");
    const before = await dashboard();
    await db.exec("reset role; insert into stock_movements(item_id,delta,reason,ref_id) values(18,-500,'sale','missing'); set local role authenticated");
    expect((await dashboard()).rows).toEqual(before.rows);
    expect((await db.query("select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and prosecdef and has_function_privilege('authenticated',oid,'execute')")).rows).toEqual([{n:0}]);
    await db.exec("reset role; update profiles set disabled=true where role='staff'; set local role authenticated");
    await as(STAFF);
    expect((await db.query("select is_member() member,is_owner() owner,(select count(*)::int from bills) bills")).rows)
      .toEqual([{member:false,owner:false,bills:0}]);
  } finally { await db.exec("rollback; reset role"); }
});

describe("account ledgers", () => {
  async function rpc(kind: string, action: string, ids: number[] = [], data = {}) {
    const r = await db.query<{ result: { id: number; balance_after: number } }>(
      "select public.accounts($1,$2,$3::bigint[],$4::jsonb) result", [kind, action, ids, JSON.stringify(data)]);
    return r.rows[0].result;
  }
  it("protects financial actions and supplier records from staff", async () => {
    await as(STAFF);
    await db.exec("set role authenticated");
    try {
      await expect(rpc("supplier","list")).rejects.toThrow(/Owner only/);
      await expect(rpc("supplier","pay",[1])).rejects.toThrow(/Owner only/);
      await expect(rpc("customer","archive",[1])).rejects.toThrow(/Owner only/);
      await expect(rpc("customer","save",[],{name:"Test",phone:"9544433221",amount:5})).rejects.toThrow(/permissions/);
    } finally { await db.exec("reset role"); }
  });
  it.each(["supplier","customer"])("links %s payments, preserves receipts through merges and archives", async kind => {
    await as(OWNER);
    await db.exec("begin");
    try {
      await db.exec("update items set qty=20 where id=18; set local role authenticated");
      const { id } = await rpc(kind,"save",[],{name:"Ledger One", phone:"9500011111",amount:200});
      const other = await rpc(kind,"save",[],{name:"Ledger Two",phone:"9500011112",amount:10});
      const payment = {request: OWNER,expected:200,amount:45.25,method:"UPI"};
      if (kind === "customer") await as(STAFF);
      const paid = await rpc(kind,"pay",[id],payment);
      expect(paid.balance_after).toBe(154.75);
      expect(await rpc(kind,"pay",[id],payment)).toEqual(paid);
      await as(OWNER);
      await rpc(kind,"merge",[other.id,id]);
      await rpc(kind,"archive",[other.id]);
      expect(await rpc(kind,"ledger",[other.id])).toMatchObject([{balance:164.75,archived:true,transactions:1}]);
      await rpc(kind,"restore",[other.id]);
      if (kind === "customer") {
        await db.query("select submit_bill($1::jsonb)",[JSON.stringify({customer_id:other.id,
          customer_name:"Ledger Two",customer_phone:"9500011112",payment_mode:"credit",received:0,
          lines:[{item_id:18,qty:1,unit_price:100}]})]);
        expect(await rpc(kind,"ledger",[other.id])).toMatchObject([{balance:264.75,transactions:2}]);
      } else {
        await db.exec("reset role; insert into purchases(supplier_name,supplier_norm,source,total,bill_total) values ('Ledger One','ledger one','manual',90,100); set local role authenticated");
        expect(await rpc(kind,"ledger",[other.id])).toMatchObject([{balance:264.75,transactions:2,total_purchased:100}]);
        await db.exec("reset role; update purchases set historical=true where supplier_norm='ledger one'; set local role authenticated");
        expect(await rpc(kind,"ledger",[other.id])).toMatchObject([{balance:164.75,total_purchased:100}]);
        await db.exec("reset role; update purchases set cancelled_at=now() where supplier_norm='ledger one'; set local role authenticated");
        expect(await rpc(kind,"ledger",[other.id])).toMatchObject([{balance:164.75,total_purchased:0}]);
      }
      await expect(rpc(kind,"delete",[other.id])).rejects.toThrow(/Archive/);
    } finally { await db.exec("rollback; reset role"); }
  });
});

describe("supplier PDF import", () => {
  const saveScan = (payload: unknown) => db.query<{ id: number }>(
    "select public.record_purchase($1::jsonb, import_catalog => true) as id", [JSON.stringify(payload)]);

  it("adds repeated rows once per line, preserves each MRP, updates existing parts and rolls back failed bills", async () => {
    await db.exec("reset role");
    const row = { part_number: "AB-1234", qty: 2, description: "Cable", mrp: 120, discount_pct: 25, rate: 90 };
    const payload = { supplier_name: "Example", invoice_no: "0001", source: "scan", update_cost: true,
      lines: [row, { ...row, mrp: 100, discount_pct: 0, rate: 100, qty: 3 }] };
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(saveScan(payload)).rejects.toThrow(/owner only/);
    await as(OWNER);
    const saved = await saveScan(payload);
    await expect(saveScan(payload)).rejects.toThrow(/DUPLICATE/);
    const snapshot = await db.query<{ item_id: number }>(
      "select item_id, mrp, discount_pct from purchase_items where purchase_id=$1 order by id", [saved.rows[0].id]);
    const item_id = snapshot.rows[0].item_id;
    expect(snapshot.rows).toEqual([{ item_id, mrp: "120.00", discount_pct: "25.00" }, { item_id, mrp: "100.00", discount_pct: "0.00" }]);
    const next = { ...payload, invoice_no: "0002", lines: [{ ...row, item_id, description: "New Cable" }] };
    await expect(saveScan({ ...next, lines: [...next.lines, { ...row, qty: 0 }] })).rejects.toThrow(/quantity/);
    await saveScan(next);
    await db.exec("reset role");
    const parts = await db.query("select qty, description, mrp, discount_pct, cost_price from items where part_number='AB-1234'");
    expect(parts.rows).toEqual([{ qty: 7, description: "New Cable", mrp: "120.00", discount_pct: "25.00", cost_price: "90.00" }]);
  });

  // Real invoices are private and deliberately excluded from source control.
  const billsDir = path.join(__dirname, "../bills");
  const jainSample = fs.existsSync(billsDir) && fs.readdirSync(billsDir).find(f => /^1180-I-.*\.pdf$/i.test(f));
  const samples = [
    ["Invoice-Copy-INV2627-1275.pdf", "INV2627-1275", 1, 30, 13504, "2026-10-27"],
    ["Sales_NS_1169_26_27.pdf", "NS/1169/26/27", 1, 4, 9600, "2026-11-17"],
    ["shiva-Sale-3571-160651.pdf", "3571", 27, 105, 22052, "2026-11-24"],
    ["shiva-Sale-3802-131032.pdf", "3802", 19, 200, 35284, "2026-12-07"],
    [jainSample || "1180.pdf", "1180", 16, 104, 15086, "2026-10-10"],
    ["2026RH293RGBILLP.pdf", "2026/RH/293", 35, 123, 28254, "2026-12-10"],
    ["Sales_NS_1222_26_27.pdf", "NS/1222/26/27", 13, 169, 21594, "2026-11-25"],
  ] as const;
  for (const [file, invoice_no, count, units, bill_total, invoice_date] of samples) {
    const local = path.join(billsDir, file);
    it.skipIf(!fs.existsSync(local))(`imports all lines of ${invoice_no} from the local PDF`, async () => {
      await db.exec("reset role");
      await as(OWNER);
      const scan = await readSupplierPdf(new Uint8Array(fs.readFileSync(local)));
      expect(scan).toMatchObject({ invoice_no, bill_total, invoice_date });
      const lines = resolvePurchaseLines(scan!.lines, [], []).map(l => purchaseRow(l, "ai_correct"));
      expect(lines).toHaveLength(count);
      const saved = await saveScan({ ...scan, lines, update_cost: true, source: "scan" });
      const result = await db.query<{ qty: number }>(`select pi.part_number, pi.description, pi.qty, pi.mrp::float, pi.discount_pct::float,
        pi.rate::float, i.qty as stock from purchase_items pi join items i on i.id=pi.item_id where purchase_id=$1 order by pi.id`,
        [saved.rows[0].id]);
      expect(result.rows).toHaveLength(count);
      expect(result.rows.reduce((sum, r) => sum + Number(r.qty), 0)).toBe(units);
      if (invoice_no.startsWith("INV")) expect(result.rows[0]).toMatchObject({
        part_number: "RK HH 32", description: "ROCKMAN CHAIN KIT PASSION PLUS A/W", mrp: 726, discount_pct: 38, rate: 450.12 });
      if (invoice_no === "1180") expect(result.rows[0]).toMatchObject({
        part_number: "STS7300", description: "ACC CABLE STAR", mrp: 147, discount_pct: 47, rate: 77.91 });
      if (invoice_no === "2026/RH/293") expect(result.rows[0]).toMatchObject({
        part_number: "02212-K0N-A00", description: "CLUTCH ASSY KIT", mrp: 1518, discount_pct: 14, rate: 1305.48 });
      if (invoice_no === "NS/1222/26/27") {
        expect(result.rows[0]).toMatchObject({ part_number: null, description: "ASK/BS/0212 BRAKE SHOE ASK/HN ACT N (F&R)", qty: 60, rate: 88.41 });
        expect(result.rows[11]).toMatchObject({ part_number: "GR0477", qty: 1, mrp: 2602 });
      }
      if (invoice_no === "NS/1169/26/27") expect(result.rows[0]).toMatchObject({
        part_number: null, description: "PETROL TANK MOTORCLE", mrp: 2400, discount_pct: 15.25, rate: 2034 });
      if (invoice_no === "3571") expect(result.rows[3]).toMatchObject({
        part_number: null, description: "STEELBIRD DRUM RUBBER SPLENDOR", qty: 60, mrp: 70, discount_pct: 45 });
      if (invoice_no === "3802") {
        expect(result.rows[5]).toMatchObject({ discount_pct: 0, mrp: 415 });
        expect(result.rows[7]).toMatchObject({ part_number: "AM HO-AS-001", qty: 2, mrp: 1122, discount_pct: 45 });
        expect(result.rows[11]).toMatchObject({ part_number: "SLD-381", qty: 4, stock: 5, mrp: 518 });
        expect(result.rows[12]).toMatchObject({ part_number: "SLD-381", qty: 1, stock: 5, mrp: 480 });
      }
    });
  }
});

it("owner quick stock saves the count once, protects staff access and deducts only on submit", async () => {
  const part = { brand: "Quick", description: "Brake shoe", part_number: "Q-120", mrp: 500 };
  const save = async (p: object, count: number, needed = 2) => (await db.query<{ item: {id:number; qty:number} }>(
    "select public.owner_bill_stock($1::jsonb, $2, $3) item", [JSON.stringify(p), count, needed])).rows[0].item;
  await as(STAFF);
  await expect(save(part, 5)).rejects.toThrow(/owner only/);
  await as(OWNER);
  await expect(save(part, 1)).rejects.toThrow(/physical stock/i);
  const item = await save(part, 5);
  expect(item.qty).toBe(5);
  await expect(save({ ...part, part_number: "q 120" }, 5)).rejects.toThrow(/already exists/i);
  const edit = { id: item.id, expected: 5 };
  await as(STAFF);
  await expect(save(edit, 6)).rejects.toThrow(/owner only/);
  await as(OWNER);
  expect((await save(edit, 6)).qty).toBe(6);
  await expect(save(edit, 8)).rejects.toThrow(/stock changed/i);
  const moves = await db.query("select delta, note from public.stock_movements where item_id=$1 order by id", [item.id]);
  expect(moves.rows).toEqual([5,1].map(delta => ({delta, note:"Stock added during billing"})));
  await db.query("select public.submit_bill($1::jsonb)", [JSON.stringify({payment_mode:"cash",lines:[{item_id:item.id,qty:2,source:"manual"}]})]);
  expect((await db.query("select qty from public.items where id=$1",[item.id])).rows).toEqual([{qty:4}]);
});

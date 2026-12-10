// Runs the real migration on an in-process Postgres (PGlite) with stubbed Supabase auth/storage,
// then exercises the RPCs end-to-end: import → stock-in → bill → alias learning → dashboard.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const OWNER = "00000000-0000-0000-0000-000000000001";
const STAFF = "00000000-0000-0000-0000-000000000002";
const STRANGER = "00000000-0000-0000-0000-000000000003";

const SUPABASE_STUBS = `
create role anon; create role authenticated; create role service_role;
create schema auth;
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
  await db.exec(`
    insert into public.items (id, brand, brand_norm, vehicle_models, description, description_norm, category, customer_price, cost_price, qty, min_qty)
    values (18, 'Hero', 'hero', '{ALL}', 'Front And Rear Wheel Bearing', 'front and rear wheel bearing', 'bearing', 105, 84, 0, 2),
           (22, 'Hero', 'hero', '{ALL}', 'Petrol Pipe', 'petrol pipe', 'fuel', 17, 17, 0, 2),
           (30, 'Lumax', 'lumax', '{HF}', 'Head Light Assembly', 'head light assembly', 'lighting', 500, 342.55, 0, 1);
  `);
}, 60_000);

describe("migration + RPCs", () => {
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
      const ok = await db.query(`select id, description, customer_price, qty from public.items`);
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
        { item_id: 22, add_qty: 4, customer_price: 18 },
        { item_id: 18, min_qty: 4 }, // unchanged value → not counted
      ]),
    ]);
    expect(r.rows[0].bulk_update_stock).toBe(2);
    await db.exec("reset role");
    const after = await db.query<{ id: number; qty: number; min_qty: number; customer_price: string }>(
      `select id, qty, min_qty, customer_price from public.items where id in (22, 30) order by id`);
    expect(after.rows[0]).toMatchObject({ qty: q22 + 4 });
    expect(Number(after.rows[0].customer_price)).toBe(18);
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
  it("staff price override is ignored; owner override is used", async () => {
    await db.exec("reset role");
    await as(OWNER);
    await db.query(`select public.change_stock(18, 5, 'purchase')`);

    await as(STAFF);
    await db.exec("set role authenticated");
    const s = await db.query<{ submit_bill: number }>(`select public.submit_bill($1::jsonb)`,
      [JSON.stringify({ payment_mode: "cash", lines: [{ item_id: 18, qty: 1, unit_price: 1 }] })]);
    await db.exec("reset role");
    const sLine = await db.query<{ unit_price: string }>(`select unit_price from public.bill_items where bill_id = $1`, [s.rows[0].submit_bill]);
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
    const u = await db.query(`update public.items set customer_price = 1 where id = 18`);
    expect(u.affectedRows).toBe(0);
    await expect(db.query(`select public.change_stock(18, 1, 'purchase')`)).rejects.toThrow(/owner only/);
    await expect(db.query(`select public.bulk_update_stock('[{"item_id":18,"customer_price":1}]'::jsonb)`)).rejects.toThrow(/owner only/);
    await db.exec("reset role");
  });
});

describe("owner admin (0006)", () => {
  it("owner creates a new item with all columns + opening stock; staff cannot", async () => {
    await db.exec("reset role");
    await as(STAFF);
    await db.exec("set role authenticated");
    await expect(db.query(`select public.owner_save_item('{"brand":"X","description":"Y","customer_price":1}'::jsonb)`))
      .rejects.toThrow(/owner only/);
    await as(OWNER);
    const r = await db.query<{ owner_save_item: number }>(`select public.owner_save_item($1::jsonb)`, [JSON.stringify({
      brand: "Minda", description: "Ignition Switch", part_number: "SW 15003", vehicle_models: ["HF", "SPL"],
      category: "electrical", mrp: 393, discount_pct: 30, cost_price: 275.1, customer_price: 350, mechanic_price: 320,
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
      customer_price: 550, cost_price: 360, mrp: 600, min_qty: 2, active: true, opening_qty: 99,
    })]);
    await db.exec("reset role");
    const it = await db.query<{ description: string; customer_price: string; qty: number }>(
      `select description, customer_price, qty from public.items where id = 30`);
    expect(it.rows[0].description).toBe("Head Light Assembly LED");
    expect(Number(it.rows[0].customer_price)).toBe(550);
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
  });
});

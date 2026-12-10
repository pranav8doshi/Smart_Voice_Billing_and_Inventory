// Excel stock file: column layout, parsing uploaded sheets, and planning the changes to show before saving.
// Pure (no DOM / DB) so it can be unit-tested; the page handles reading/writing the .xlsx file.
import { normalizeText } from "@/lib/text/normalize";

export type ItemRecord = {
  id: number; brand: string; part_number: string | null; vehicle_models: string[]; description: string;
  category: string | null; qty: number; min_qty: number; customer_price: number; mrp: number | null;
  cost_price: number | null; discount_pct: number | null; mechanic_price: number | null;
  rack_location: string | null; keywords: string; active: boolean;
};

type FieldKey = Exclude<keyof ItemRecord, "id" | "qty">;
type Kind = "text" | "number" | "int" | "models" | "bool";

/** Columns of the downloaded stock file (also accepted on upload). Order = column order in Excel. */
export const STOCK_COLUMNS: { key: keyof ItemRecord; title: string; kind: Kind; aliases: string[] }[] = [
  { key: "id", title: "ID", kind: "int", aliases: ["id", "itemid", "item id"] },
  { key: "brand", title: "Brand", kind: "text", aliases: ["brand", "company", "companyname", "make"] },
  { key: "part_number", title: "Part Number", kind: "text", aliases: ["partnumber", "partno", "part", "code", "partcode"] },
  { key: "vehicle_models", title: "Bike Models", kind: "models", aliases: ["bikemodels", "bikemodel", "model", "models", "carmodel", "vehicle", "vehiclemodels"] },
  { key: "description", title: "Description", kind: "text", aliases: ["description", "item", "itemname", "name", "product", "partname"] },
  { key: "category", title: "Category", kind: "text", aliases: ["category", "type"] },
  { key: "qty", title: "Quantity", kind: "int", aliases: ["quantity", "qty", "stock", "pcs", "nos"] },
  { key: "min_qty", title: "Min Qty", kind: "int", aliases: ["minqty", "minimumqty", "reorder", "reorderlevel", "minstock"] },
  { key: "customer_price", title: "Customer Price", kind: "number", aliases: ["customerprice", "sellingprice", "price", "cprice", "saleprice", "rate"] },
  { key: "mrp", title: "MRP", kind: "number", aliases: ["mrp"] },
  { key: "cost_price", title: "Cost Price", kind: "number", aliases: ["costprice", "cost", "buyingprice", "purchaseprice", "finalprice", "purchaserate"] },
  { key: "discount_pct", title: "Discount %", kind: "number", aliases: ["discount", "discountpct", "disc"] },
  { key: "mechanic_price", title: "Mechanic Price", kind: "number", aliases: ["mechanicprice", "mprice", "marketprice"] },
  { key: "rack_location", title: "Rack", kind: "text", aliases: ["rack", "racklocation", "shelf", "location"] },
  { key: "keywords", title: "Other Names", kind: "text", aliases: ["othernames", "keywords", "aliases"] },
  { key: "active", title: "Active (Yes/No)", kind: "bool", aliases: ["active", "activeyesno", "status"] },
];

/** Columns for the "add stock" template (a subset; ID optional). */
export const ADD_TEMPLATE_KEYS: (keyof ItemRecord)[] =
  ["id", "brand", "part_number", "vehicle_models", "description", "qty", "cost_price", "customer_price", "mrp"];

export type SheetRow = Partial<Omit<ItemRecord, "vehicle_models">> & { vehicle_models?: string[]; rowNo: number };
export type RowError = { rowNo: number; message: string };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, "").replace(/%/g, "pct");

function cellText(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

function parseCell(v: unknown, kind: Kind): { ok: true; value: unknown } | { ok: false } {
  const t = cellText(v);
  if (t === "") return { ok: true, value: undefined }; // blank = no change / not given
  switch (kind) {
    case "text": return { ok: true, value: t.replace(/\s+/g, " ") };
    case "models": return { ok: true, value: Array.from(new Set(t.split(/[,/]/).map((m) => m.trim().toUpperCase()).filter(Boolean))) };
    case "bool": {
      const b = t.toLowerCase();
      if (["yes", "y", "true", "1", "active"].includes(b)) return { ok: true, value: true };
      if (["no", "n", "false", "0", "inactive", "retired"].includes(b)) return { ok: true, value: false };
      return { ok: false };
    }
    default: {
      const n = typeof v === "number" ? v : Number(t.replace(/[₹,\s]/g, ""));
      if (!Number.isFinite(n) || n < 0) return { ok: false };
      if (kind === "int" && !Number.isInteger(n)) return { ok: false };
      return { ok: true, value: n };
    }
  }
}

/** Read sheet rows (array of arrays from the .xlsx) into typed records. Header row = first row with a known column. */
export function parseSheet(rows: unknown[][]): { records: SheetRow[]; errors: RowError[]; columns: (keyof ItemRecord)[] } {
  const errors: RowError[] = [];
  const headerIdx = rows.findIndex((r) =>
    r.some((c) => STOCK_COLUMNS.some((col) => col.aliases.map(squash).includes(squash(cellText(c))) || squash(col.title) === squash(cellText(c)))));
  if (headerIdx < 0) return { records: [], errors: [{ rowNo: 1, message: "No header row found (need columns like Brand, Description, Quantity)" }], columns: [] };

  const colMap = new Map<number, (typeof STOCK_COLUMNS)[number]>();
  rows[headerIdx].forEach((c, i) => {
    const h = squash(cellText(c));
    const col = STOCK_COLUMNS.find((x) => squash(x.title) === h || x.aliases.map(squash).includes(h));
    if (col && ![...colMap.values()].includes(col)) colMap.set(i, col);
  });

  const records: SheetRow[] = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (row.every((c) => cellText(c) === "")) continue;
    const rec: SheetRow = { rowNo: r + 1 };
    let bad = false;
    for (const [i, col] of colMap) {
      const p = parseCell(row[i], col.kind);
      if (!p.ok) {
        errors.push({ rowNo: r + 1, message: `"${cellText(row[i])}" is not a valid ${col.title}` });
        bad = true;
      } else if (p.value !== undefined) {
        (rec as Record<string, unknown>)[col.key] = p.value;
      }
    }
    if (!bad) records.push(rec);
  }
  return { records, errors, columns: [...colMap.values()].map((c) => c.key) };
}

// ───────── planning ─────────

export type FieldChange = { field: FieldKey; label: string; from: unknown; to: unknown };
export type Plan =
  | { op: "create"; rowNo: number; fields: Partial<ItemRecord>; qty: number; label: string }
  | { op: "update"; rowNo: number; id: number; label: string; changes: FieldChange[]; qty?: { from: number; to: number } }
  | { op: "add"; rowNo: number; id: number; label: string; addQty: number; fromQty: number; changes: FieldChange[] };

const EDITABLE: FieldKey[] = ["brand", "part_number", "vehicle_models", "description", "category", "min_qty", "customer_price",
  "mrp", "cost_price", "discount_pct", "mechanic_price", "rack_location", "keywords", "active"];
const titleOf = (k: string) => STOCK_COLUMNS.find((c) => c.key === k)?.title ?? k;
const labelOf = (i: { brand: string; description: string }) => `${i.brand} ${i.description}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 0.005);

function diffFields(rec: SheetRow, cur: ItemRecord, keys: FieldKey[]): FieldChange[] {
  const out: FieldChange[] = [];
  for (const k of keys) {
    const to = (rec as Record<string, unknown>)[k];
    if (to === undefined) continue; // blank cell → keep
    const from = cur[k];
    if (k === "brand" || k === "description") {
      if (String(to).toLowerCase() === String(from).toLowerCase()) continue;
    }
    if (!same(from, to)) out.push({ field: k, label: titleOf(k), from, to });
  }
  return out;
}

function newItemFields(rec: SheetRow): { fields?: Partial<ItemRecord>; error?: string } {
  if (!rec.brand || !rec.description) return { error: "New item needs Brand and Description" };
  if (rec.customer_price == null) return { error: `New item "${rec.description}" needs a Customer Price` };
  const fields: Partial<ItemRecord> = {};
  for (const k of EDITABLE) if ((rec as Record<string, unknown>)[k] !== undefined) (fields as Record<string, unknown>)[k] = (rec as Record<string, unknown>)[k];
  return { fields };
}

/** Uploaded copy of the downloaded stock file: rows with ID update that item; rows without ID are new items. */
export function planStockFileUpdate(records: SheetRow[], current: ItemRecord[]) {
  const byId = new Map(current.map((c) => [c.id, c]));
  const plans: Plan[] = [];
  const errors: RowError[] = [];
  const seen = new Set<number>();
  for (const rec of records) {
    if (rec.id != null) {
      const cur = byId.get(rec.id);
      if (!cur) { errors.push({ rowNo: rec.rowNo, message: `ID ${rec.id} doesn't exist (remove the ID to add it as a new item)` }); continue; }
      if (seen.has(rec.id)) { errors.push({ rowNo: rec.rowNo, message: `ID ${rec.id} appears twice in the file` }); continue; }
      seen.add(rec.id);
      const changes = diffFields(rec, cur, EDITABLE);
      const qty = rec.qty != null && rec.qty !== cur.qty ? { from: cur.qty, to: rec.qty } : undefined;
      if (changes.length || qty) plans.push({ op: "update", rowNo: rec.rowNo, id: cur.id, label: labelOf(cur), changes, qty });
    } else {
      const n = newItemFields(rec);
      if (n.error) { errors.push({ rowNo: rec.rowNo, message: n.error }); continue; }
      plans.push({ op: "create", rowNo: rec.rowNo, fields: n.fields!, qty: rec.qty ?? 0, label: `${rec.brand} ${rec.description}` });
    }
  }
  return { plans, errors };
}

const normPn = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * "Add stock" sheet: match each row to an existing item (ID → unique part number → brand + description),
 * add its quantity; unmatched rows become new items. Same item twice in the sheet → quantities are summed.
 * With updatePrices, price columns in the sheet also update existing items.
 */
export function planStockAdd(records: SheetRow[], current: ItemRecord[], opts: { updatePrices: boolean }) {
  const byId = new Map(current.map((c) => [c.id, c]));
  const byPn = new Map<string, ItemRecord[]>();
  const byName = new Map<string, ItemRecord[]>();
  for (const c of current) {
    const pn = normPn(c.part_number);
    if (pn.length >= 3) byPn.set(pn, [...(byPn.get(pn) ?? []), c]);
    const nk = `${c.brand.toLowerCase()}|${normalizeText(c.description)}`;
    byName.set(nk, [...(byName.get(nk) ?? []), c]);
  }

  const plans: Plan[] = [];
  const errors: RowError[] = [];
  const addById = new Map<number, Extract<Plan, { op: "add" }>>();
  const priceKeys: FieldKey[] = ["customer_price", "cost_price", "mrp"];

  for (const rec of records) {
    if (rec.qty == null || rec.qty <= 0) { errors.push({ rowNo: rec.rowNo, message: "Quantity must be more than 0" }); continue; }

    let match: ItemRecord | undefined;
    if (rec.id != null) {
      match = byId.get(rec.id);
      if (!match) { errors.push({ rowNo: rec.rowNo, message: `ID ${rec.id} doesn't exist` }); continue; }
    } else {
      const pnHits = byPn.get(normPn(rec.part_number)) ?? [];
      const nameHits = rec.brand && rec.description
        ? byName.get(`${rec.brand.toLowerCase()}|${normalizeText(rec.description)}`) ?? [] : [];
      if (pnHits.length === 1) match = pnHits[0];
      else if (nameHits.length === 1) match = nameHits[0];
      else if (pnHits.length > 1 || nameHits.length > 1) {
        errors.push({ rowNo: rec.rowNo, message: `"${rec.brand ?? ""} ${rec.description ?? rec.part_number}" matches several items — add the ID column` });
        continue;
      }
    }

    if (match) {
      const existing = addById.get(match.id);
      if (existing) { existing.addQty += rec.qty; continue; }
      const p: Extract<Plan, { op: "add" }> = {
        op: "add", rowNo: rec.rowNo, id: match.id, label: labelOf(match), addQty: rec.qty, fromQty: match.qty,
        changes: opts.updatePrices ? diffFields(rec, match, priceKeys) : [],
      };
      addById.set(match.id, p);
      plans.push(p);
    } else {
      const n = newItemFields(rec);
      if (n.error) { errors.push({ rowNo: rec.rowNo, message: `Not found in stock. ${n.error}` }); continue; }
      plans.push({ op: "create", rowNo: rec.rowNo, fields: n.fields!, qty: rec.qty, label: `${rec.brand} ${rec.description}` });
    }
  }
  return { plans, errors };
}

/** Convert confirmed plans into the payload for apply_item_changes(). */
export function plansToOps(plans: Plan[]) {
  const withNorm = (f: Partial<ItemRecord>) => ({
    ...f,
    ...(f.brand ? { brand_norm: f.brand.toLowerCase() } : {}),
    ...(f.description ? { description_norm: normalizeText(f.description) } : {}),
  });
  const fieldsOf = (changes: FieldChange[]) =>
    withNorm(Object.fromEntries(changes.map((c) => [c.field, c.to])) as Partial<ItemRecord>);
  return plans.map((p) =>
    p.op === "create" ? { op: "create", fields: withNorm(p.fields), qty: p.qty }
      : p.op === "update" ? { op: "update", id: p.id, fields: fieldsOf(p.changes), ...(p.qty ? { set_qty: p.qty.to } : {}) }
        : { op: "add", id: p.id, add_qty: p.addQty, fields: fieldsOf(p.changes) });
}

/** Rows for the downloadable stock file (header + one row per item). */
export function stockFileRows(items: ItemRecord[]): (string | number | null)[][] {
  const header = STOCK_COLUMNS.map((c) => c.title);
  const body = items.map((i) => STOCK_COLUMNS.map((c) => {
    const v = i[c.key];
    if (c.key === "vehicle_models") return (v as string[]).join(", ");
    if (c.key === "active") return v ? "Yes" : "No";
    return (v as string | number | null) ?? null;
  }));
  return [header, ...body];
}

export function addTemplateRows(): (string | number | null)[][] {
  const cols = ADD_TEMPLATE_KEYS.map((k) => STOCK_COLUMNS.find((c) => c.key === k)!);
  return [
    cols.map((c) => c.title),
    ["", "Hero", "6301", "ALL", "Front And Rear Wheel Bearing", 10, 84, 105, 105].slice(0, cols.length),
  ];
}

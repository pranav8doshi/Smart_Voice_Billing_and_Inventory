"use client";
import { buyingPrice } from "@/lib/payments";
import { validAmount } from "@/lib/validation";
import { validStockQty } from "@/lib/inventory/bulk";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { normalizeText } from "@/lib/text/normalize";

/** Every editable column of an item (qty changes go through stock movements, not this form). */
type FullItem = {
  id?: number;
  brand: string;
  part_number: string;
  vehicle_models: string; // comma/slash separated in the form
  description: string;
  category: string;
  keywords: string;
  mrp: string;
  discount_pct: string;
  cost_price: string;
  min_qty: string;
  rack_location: string;
  active: boolean;
  opening_qty: string; // new items only
};

const EMPTY: FullItem = {
  brand: "", part_number: "", vehicle_models: "ALL", description: "", category: "", keywords: "",
  mrp: "", discount_pct: "", cost_price: "", min_qty: "2",
  rack_location: "", active: true, opening_qty: "",
};

const CATEGORIES = ["tyre", "tube", "oil", "battery", "bearing", "chain", "cable", "lighting", "brake", "filter", "clutch",
  "wheel", "suspension", "locks", "engine", "body", "electrical", "frame", "fuel", "controls"];

const ADD_CATEGORY_VALUE = "__new__";

const s = (v: unknown) => (v == null ? "" : String(v));

/** Owner-only form: create a new item or edit all columns of an existing one. */
export function ItemForm({ itemId, onSaved, onCancel, initial, hideOpeningQty }: {
  itemId: number | null;
  onSaved: (id: number) => void;
  onCancel: () => void;
  /** Prefill for a new item (e.g. from a supplier bill line). */
  initial?: Partial<Pick<FullItem, "brand" | "description" | "part_number" | "cost_price" | "mrp" | "discount_pct">>;
  /** Hide "opening stock" when the caller adds stock itself (supplier bill). */
  hideOpeningQty?: boolean;
}) {
  const [form, setForm] = useState<FullItem | null>(itemId ? null : { ...EMPTY, ...initial });
  const [categories, setCategories] = useState<string[]>(() => [...CATEGORIES].sort((a, b) => a.localeCompare(b)));
  const [addingCategory, setAddingCategory] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Load distinct saved categories from existing stock so custom categories appear in the dropdown.
  useEffect(() => {
    let alive = true;
    supabaseBrowser()
      .from("items")
      .select("category")
      .not("category", "is", null)
      .limit(5000)
      .then(({ data }) => {
        if (!alive || !data) return;
        const byLower = new Map<string, string>();
        for (const c of CATEGORIES) byLower.set(c.toLowerCase(), c);
        for (const r of data) {
          const val = String(r.category ?? "").trim();
          if (val && !byLower.has(val.toLowerCase())) byLower.set(val.toLowerCase(), val);
        }
        setCategories(Array.from(byLower.values()).sort((a, b) => a.localeCompare(b)));
      });
    return () => {
      alive = false;
    };
  }, []);

  const categoryOptions = useMemo(() => {
    const current = form?.category.trim();
    if (!current || categories.some((c) => c.toLowerCase() === current.toLowerCase())) return categories;
    return [...categories, current].sort((a, b) => a.localeCompare(b));
  }, [categories, form?.category]);

  // Load all columns (cost/mechanic price come via the owner-only RPC).
  useEffect(() => {
    if (!itemId) return;
    let alive = true;
    supabaseBrowser().rpc("owner_items").eq("id", itemId).maybeSingle().then(({ data, error }) => {
      if (!alive) return;
      if (error || !data) return setErr(error?.message ?? "Item not found");
      const r = data as Record<string, unknown>;
      setForm({
        id: Number(r.id), brand: s(r.brand), part_number: s(r.part_number),
        vehicle_models: ((r.vehicle_models as string[]) ?? []).join(", "), description: s(r.description),
        category: s(r.category), keywords: s(r.keywords), mrp: s(r.mrp), discount_pct: s(r.discount_pct),
        cost_price: s(r.cost_price),
        min_qty: s(r.min_qty), rack_location: s(r.rack_location), active: Boolean(r.active), opening_qty: "",
      });
    });
    return () => {
      alive = false;
    };
  }, [itemId]);

  if (!form) return <p className="py-6 text-center text-slate-500">{err ?? "Loading…"}</p>;

  const set = (k: keyof FullItem, v: string | boolean) => setForm({ ...form, [k]: v });

  async function save() {
    if (!form) return;
    setErr(null);
    if (!form.brand.trim() || !form.description.trim()) return setErr("Company and Part Name are required.");
    if (!validAmount(form.mrp, false, 8)) return setErr("Enter a non-negative MRP with up to two decimal places.");
    if (form.cost_price && !validAmount(form.cost_price, false, 8)) return setErr("Enter a valid non-negative cost price.");
    if (form.discount_pct && (!validAmount(form.discount_pct) || Number(form.discount_pct) > 100)) {
      return setErr("Discount must be between 0 and 100 percent.");
    }
    if (!validStockQty(form.min_qty) || (form.opening_qty && !validStockQty(form.opening_qty))) {
      return setErr("Reorder and opening quantities must be non-negative whole numbers.");
    }
    const models = form.vehicle_models.split(/[,/]/).map((m) => m.trim().toUpperCase()).filter(Boolean);
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("owner_save_item", {
      p: {
        id: form.id ?? null,
        brand: form.brand.trim(),
        brand_norm: form.brand.trim().toLowerCase(),
        part_number: form.part_number,
        vehicle_models: models.length ? models : ["ALL"],
        description: form.description.trim(),
        description_norm: normalizeText(form.description),
        category: form.category.trim(),
        keywords: form.keywords,
        mrp: form.mrp,
        discount_pct: form.discount_pct,
        cost_price: form.cost_price,
        min_qty: form.min_qty,
        rack_location: form.rack_location,
        active: form.active,
        opening_qty: form.id ? "" : form.opening_qty,
      },
    });
    setBusy(false);
    if (error) return setErr(error.message);
    onSaved(Number(data));
  }

  const text = (k: keyof FullItem, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">{label}
      <input className="input mt-1" type="text" autoComplete={props.inputMode ? "off" : undefined}
        value={form[k] as string} onChange={(e) => set(k, e.target.value)} {...props} />
    </label>
  );
  const money = (k: keyof FullItem, label: string) =>
    text(k, label, { inputMode: "decimal", onChange: (e) => {
      const next = { ...form, [k]: e.target.value };
      if (k === "mrp" || k === "discount_pct") next.cost_price = buyingPrice(next.mrp, next.discount_pct);
      setForm(next);
    } });

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {text("brand", "Company *", { placeholder: "Hero, Honda, Lumax…" })}
        {text("part_number", "Part number")}
      </div>
      {text("description", "Part Name *", { placeholder: "Front and rear wheel bearing" })}
      {text("vehicle_models", "Bike models (comma separated, ALL = any)", { placeholder: "SPL, HF, PASSION" })}
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm">Category
          {addingCategory ? (
            <div className="mt-1 flex gap-1.5">
              <input
                className="input min-w-0 flex-1"
                autoFocus
                placeholder="e.g. gasket, helmet"
                value={form.category}
                onChange={(e) => set("category", e.target.value)}
              />
              <button
                type="button"
                className="rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                onClick={() => {
                  setAddingCategory(false);
                  const trimmed = form.category.trim();
                  if (!categoryOptions.some((c) => c.toLowerCase() === trimmed.toLowerCase())) set("category", "");
                }}
              >
                List
              </button>
            </div>
          ) : (
            <select
              className="input mt-1"
              value={categoryOptions.find((c) => c.toLowerCase() === form.category.trim().toLowerCase()) ?? form.category}
              onChange={(e) => {
                if (e.target.value === ADD_CATEGORY_VALUE) {
                  setAddingCategory(true);
                  set("category", "");
                } else {
                  set("category", e.target.value);
                }
              }}
            >
              <option value="">—</option>
              {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value={ADD_CATEGORY_VALUE}>+ Add new category…</option>
            </select>
          )}
        </label>
        {text("rack_location", "Rack / shelf")}
      </div>
      {text("keywords", "Other names customers use (Hindi/Marathi ok)", { placeholder: "batti, बत्ती, light" })}

      <div className="grid grid-cols-2 gap-2">
        {money("mrp", "MRP ₹ *")}
        <div className="lg:col-start-1 lg:row-start-2">{money("discount_pct", "Discount %")}</div>
        <div className="lg:col-start-2 lg:row-start-1">{money("cost_price", "Cost Price ₹")}</div>
        {text("min_qty", "Reorder at (min qty)", { inputMode: "numeric", onChange: (e) => set("min_qty", e.target.value) })}
      </div>
      {!form.id && !hideOpeningQty && text("opening_qty", "Opening stock (qty on shelf now)", {
        inputMode: "numeric", onChange: (e) => set("opening_qty", e.target.value),
      })}

      {form.id && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
          Active (untick to retire this item — it stays in history but is hidden from billing)
        </label>
      )}

      {err && <p className="text-sm text-red-700">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-secondary flex-1" onClick={onCancel}>Cancel</button>
        <button className="btn-primary flex-1" onClick={save} disabled={busy}>{busy ? "Saving…" : form.id ? "Save changes" : "Add item"}</button>
      </div>
    </div>
  );
}

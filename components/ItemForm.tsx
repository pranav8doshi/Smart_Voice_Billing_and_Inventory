"use client";
import { useEffect, useState } from "react";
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
  customer_price: string;
  mechanic_price: string;
  min_qty: string;
  rack_location: string;
  active: boolean;
  opening_qty: string; // new items only
};

const EMPTY: FullItem = {
  brand: "", part_number: "", vehicle_models: "ALL", description: "", category: "", keywords: "",
  mrp: "", discount_pct: "", cost_price: "", customer_price: "", mechanic_price: "", min_qty: "2",
  rack_location: "", active: true, opening_qty: "",
};

const CATEGORIES = ["tyre", "tube", "oil", "battery", "bearing", "chain", "cable", "lighting", "brake", "filter", "clutch",
  "wheel", "suspension", "locks", "engine", "body", "electrical", "frame", "fuel", "controls"];

const s = (v: unknown) => (v == null ? "" : String(v));

/** Owner-only form: create a new item or edit all columns of an existing one. */
export function ItemForm({ itemId, onSaved, onCancel, initial, hideOpeningQty }: {
  itemId: number | null;
  onSaved: (id: number) => void;
  onCancel: () => void;
  /** Prefill for a new item (e.g. from a supplier bill line). */
  initial?: Partial<Pick<FullItem, "brand" | "description" | "part_number" | "cost_price" | "customer_price">>;
  /** Hide "opening stock" when the caller adds stock itself (supplier bill). */
  hideOpeningQty?: boolean;
}) {
  const [form, setForm] = useState<FullItem | null>(itemId ? null : { ...EMPTY, ...initial });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
        cost_price: s(r.cost_price), customer_price: s(r.customer_price), mechanic_price: s(r.mechanic_price),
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
    if (!form.brand.trim() || !form.description.trim()) return setErr("Brand and description are required.");
    if (form.customer_price === "" || Number(form.customer_price) < 0) return setErr("Enter the customer price.");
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
        category: form.category,
        keywords: form.keywords,
        mrp: form.mrp,
        discount_pct: form.discount_pct,
        cost_price: form.cost_price,
        customer_price: form.customer_price,
        mechanic_price: form.mechanic_price,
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
      <input className="input mt-1" value={form[k] as string} onChange={(e) => set(k, e.target.value)} {...props} />
    </label>
  );
  const money = (k: keyof FullItem, label: string) =>
    text(k, label, { inputMode: "decimal", onChange: (e) => set(k, e.target.value.replace(/[^\d.]/g, "")) });

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {text("brand", "Brand *", { placeholder: "Hero, Honda, Lumax…" })}
        {text("part_number", "Part number")}
      </div>
      {text("description", "Description *", { placeholder: "Front and rear wheel bearing" })}
      {text("vehicle_models", "Bike models (comma separated, ALL = any)", { placeholder: "SPL, HF, PASSION" })}
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm">Category
          <select className="input mt-1" value={form.category} onChange={(e) => set("category", e.target.value)}>
            <option value="">—</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {text("rack_location", "Rack / shelf")}
      </div>
      {text("keywords", "Other names customers use (Hindi/Marathi ok)", { placeholder: "batti, बत्ती, light" })}

      <div className="grid grid-cols-2 gap-2">
        {money("customer_price", "Customer price ₹ *")}
        {money("mrp", "MRP ₹")}
        {money("cost_price", "Cost / buying price ₹")}
        {money("discount_pct", "Discount %")}
        {money("mechanic_price", "Mechanic price ₹")}
        {text("min_qty", "Reorder at (min qty)", { inputMode: "numeric", onChange: (e) => set("min_qty", e.target.value.replace(/\D/g, "")) })}
      </div>
      {!form.id && !hideOpeningQty && text("opening_qty", "Opening stock (qty on shelf now)", {
        inputMode: "numeric", onChange: (e) => set("opening_qty", e.target.value.replace(/\D/g, "")),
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

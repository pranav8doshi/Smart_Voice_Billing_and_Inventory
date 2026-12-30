import { supabaseBrowser } from "./supabase/browser";
import type { Bill } from "./billLayout";

export async function loadBill(id: string | number, signal: AbortSignal): Promise<Bill | null> {
  const full = "id, revision, customer_id, total, payment_mode, created_at, customer_name, customer_phone, customer_address, "
    + "items_total, pkg_fwd, scheme, previous_balance, received, balance_after, bill_no, bill_date, round_off, "
    + "bill_items(id, item_id, description, qty, unit_price, line_total, part_number, mrp, discount_pct, model_text, items(brand, qty, part_number, mrp, vehicle_models))";
  const fetchBill = (columns: string) =>
    supabaseBrowser().from("bills").select(columns).eq("id", id).abortSignal(signal).maybeSingle();
  let result = await fetchBill(full);
  // Keep viewing and printing available while the database migration rolls out.
  if (result.error?.code === "42703") {
    result = await fetchBill(full.replace("discount_pct, model_text, ", ""));
    if (result.error?.code === "42703" && result.error.message.includes("revision")) {
      result = await fetchBill(full.replace("revision, ", "").replace("discount_pct, model_text, ", ""));
    }
  }
  const { data, error } = result;
  if (error) throw error;
  return data as unknown as Bill | null;
}

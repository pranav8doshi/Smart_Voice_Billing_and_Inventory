import { supabaseBrowser } from "./supabase/browser";
import type { Bill } from "./billLayout";

export async function loadBill(id: string | number, signal: AbortSignal): Promise<Bill | null> {
  const full = "id, total, payment_mode, created_at, customer_name, customer_phone, customer_address, "
    + "items_total, pkg_fwd, scheme, previous_balance, received, balance_after, bill_no, bill_date, round_off, "
    + "bill_items(id, description, qty, unit_price, line_total, part_number, mrp, items(part_number, mrp, vehicle_models))";
  const { data, error } = await supabaseBrowser().from("bills").select(full).eq("id", id).abortSignal(signal).maybeSingle();
  if (error) throw error;
  return data as unknown as Bill | null;
}

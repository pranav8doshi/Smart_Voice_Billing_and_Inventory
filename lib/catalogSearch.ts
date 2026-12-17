import type { SupabaseClient } from "@supabase/supabase-js";

export async function searchCatalog(sb: SupabaseClient, query: string, signal: AbortSignal) {
  const limit = 15;
  const terms = [...new Set(query.split(/\s+/).filter(Boolean))];
  // A part number can separate brand and model in search_text. Match every
  // word before limiting the results, even when entered in reverse order.
  if (terms.length > 1) {
    const matches = sb.from("items")
      .select("id,brand,part_number,vehicle_models,description,mrp,qty,min_qty")
      .eq("active", true);
    for (const term of terms) {
      const literal = term.replace(/[\\%_]/g, "\\$&");
      matches.like("search_text", "%" + literal + "%");
    }
    const result = await matches.order("description").order("id").limit(limit).abortSignal(signal);
    if (result.error || result.data.length || signal.aborted) return result;
  }
  return sb.rpc("search_items", { q: query, lim: limit }).abortSignal(signal);
}

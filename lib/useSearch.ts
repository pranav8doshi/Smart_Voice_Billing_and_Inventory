"use client";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { createSearch, customerFilter, customerTerm, type FetchRows } from "./search";
import { supabaseBrowser } from "./supabase/browser";

export function useSearch<T>(term: string | null, fetchRows: FetchRows<T>, revision = 0) {
  const userId = useAuth().profile.user_id;
  const scope = useMemo(() => ({ userId, revision, search: createSearch(fetchRows) }), [fetchRows, userId, revision]);
  const request = useMemo(() => ({ term, scope }), [term, scope]);
  const [result, setResult] = useState<{ request: typeof request; rows: T[]; error?: string }>();
  useEffect(() => {
    if (request.term === null) return;
    return request.scope.search(request.term, (rows, error) => setResult({ request, rows, error }));
  }, [request]);
  // Don't let Enter select a row from the previous term during the debounce.
  return result?.request === request ? { rows: result.rows, error: result.error, loading: false }
    : { rows: [], error: undefined, loading: term !== null };
}

function customerLoader(directory: boolean) {
  return async (term: string, signal: AbortSignal) => {
    const query = supabaseBrowser().from("customers")
      .select("id, name, phone, address, balance, updated_at")
      .eq("archived", false)
      .order("updated_at", { ascending: false }).limit(directory ? 200 : 8);
    if (term) query.or(customerFilter(term, directory));
    const { data, error } = await query.abortSignal(signal);
    if (error) throw error;
    return (data ?? []).map(r => ({
      id: Number(r.id), name: String(r.name ?? ""), phone: r.phone ? String(r.phone) : null,
      address: r.address ? String(r.address) : null, balance: Number(r.balance ?? 0),
      updated_at: String(r.updated_at ?? ""),
    }));
  };
}

const directoryLoader = customerLoader(true);
const suggestionLoader = customerLoader(false);

export function useCustomers(value: string | null, directory = false, revision = 0) {
  return useSearch(value === null ? null : customerTerm(value), directory ? directoryLoader : suggestionLoader, revision);
}

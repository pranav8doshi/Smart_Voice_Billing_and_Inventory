import { devanagariDigitsToAscii } from "./text/normalize";

export type FetchRows<T> = (term: string, signal: AbortSignal) => Promise<T[]>;

// Each mounted search box owns a small memory-only cache. Never cache failures.
export function createSearch<T>(fetchRows: FetchRows<T>) {
  const cache = new Map<string, { rows: T[]; expires: number }>();
  return (term: string, receive: (rows: T[], error?: string) => void) => {
    const controller = new AbortController();
    const { signal } = controller;
    const hit = cache.get(term);
    const immediate = !term || /^\d{10}$/.test(term) || (hit && hit.expires > Date.now());
    const timer = setTimeout(async () => {
      if (hit && hit.expires > Date.now()) return receive(hit.rows);
      try {
        const rows = await fetchRows(term, signal);
        if (signal.aborted) return;
        cache.delete(term);
        if (cache.size >= 16) cache.delete(cache.keys().next().value!);
        cache.set(term, { rows, expires: Date.now() + 5000 });
        receive(rows);
      } catch {
        if (!signal.aborted) receive([], "Search failed. Please retry.");
      }
    }, immediate ? 0 : 90);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  };
}

export function customerTerm(input: string) {
  const text = devanagariDigitsToAscii(input.trim());
  if (/^[+\d\s().-]+$/.test(text)) {
    const digits = text.replace(/\D/g, "");
    return /^(91|0)\d{10}$/.test(digits) ? digits.slice(-10) : digits;
  }
  return text.replace(/[,()%_*"\\]/g, " ").trim().replace(/\s+/g, " ").toLowerCase();
}

export function customerFilter(term: string, directory: boolean) {
  const fields = [`name.ilike.%${term}%`];
  if (directory) fields.push(`address.ilike.%${term}%`);
  if (/^\d+$/.test(term)) {
    fields.push(`phone.ilike.%${term}%`);
    if (term.length === 10) fields.push(`customer_key.eq.p:${term}`);
    else if (term.length >= 3) fields.push(`customer_key.ilike.%${term}%`);
  }
  return fields.join(",");
}

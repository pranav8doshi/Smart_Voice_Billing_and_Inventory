import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { normalizeText } from "./text/normalize";
import { searchCatalog } from "./catalogSearch";

function catalog() {
  const requests: URL[] = [];
  const sb = createClient("https://example.test", "test", {
    auth: { persistSession: false },
    global: {
      fetch: async input => {
        const url = new URL(String(input));
        requests.push(url);
        const text = "hero 17920ktp305s pleasure accelerator cable";
        const filters = url.searchParams.getAll("search_text");
        const match = filters.length && filters.every(f => text.includes(f.slice(6, -1)));
        return Response.json(match ? [{ part_number: "17920KTP305S" }] : []);
      },
    },
  });
  return { requests, search: (q: string) => searchCatalog(sb, normalizeText(q), new AbortController().signal) };
}

it.each(["Hero Pleasure", "pleasure hero", "hero ple", "Pleasure Acc Cable Hero"])(
  "matches brand and model across the part number for %s", async query => {
    const { search, requests } = catalog();
    expect((await search(query)).data).toEqual([{ part_number: "17920KTP305S" }]);
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.get("active")).toBe("eq.true");
    expect(requests[0].searchParams.get("limit")).toBe("15");
  },
);

it("keeps fuzzy fallback for misspellings and direct lookup for part numbers", async () => {
  const { search, requests } = catalog();
  await search("hero plesure");
  await search("17920KTP305S");
  expect(requests.map(r => r.pathname)).toEqual([
    "/rest/v1/items", "/rest/v1/rpc/search_items", "/rest/v1/rpc/search_items",
  ]);
});

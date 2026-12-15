import { expect, it } from "vitest";
import { allItems } from "./pages";

it("reads past a small server cap and gaps in IDs", async () => {
  const rows = [{ id: 1 }, { id: 5 }, { id: 10 }];
  expect(await allItems(async after => ({
    data: rows.filter(r => r.id > after).slice(0, 2), error: null,
  }))).toEqual(rows);
});

it("never returns a partial export if the second page fails or repeats", async () => {
  await expect(allItems(async after => after
    ? { data: null, error: { message: "offline" } }
    : { data: [{ id: 1 }], error: null })).rejects.toThrow("offline");
  await expect(allItems(async () => ({ data: [{ id: 1 }], error: null }))).rejects.toThrow("Invalid stock page");
});

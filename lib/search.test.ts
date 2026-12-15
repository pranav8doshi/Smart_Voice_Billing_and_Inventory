import { afterEach, expect, it, vi } from "vitest";
import { createSearch, customerFilter, customerTerm } from "./search";

afterEach(() => { vi.useRealTimers(); });

it("groups fast typing into one request 90 ms after the last edit", async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  const search = createSearch(async term => { calls.push(term); return [term]; });
  const received: string[][] = [];
  for (const key of ["be", "bea", "bear"]) {
    const cancel = search(key, rows => received.push(rows));
    await vi.advanceTimersByTimeAsync(50);
    cancel();
  }
  search("bearing", rows => received.push(rows));
  await vi.advanceTimersByTimeAsync(89);
  expect(calls).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toEqual(["bearing"]);
  expect(received).toEqual([["bearing"]]);
});

it("starts recent and full mobile searches immediately and reuses results for at most five seconds", async () => {
  vi.useFakeTimers();
  let requests = 0;
  const values: number[] = [];
  const search = createSearch(async () => [++requests]);
  for (const key of ["", "9876543210", "9876543210"]) {
    search(key, rows => values.push(rows[0]));
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(values).toEqual([1, 2, 2]);
  await vi.advanceTimersByTimeAsync(5001);
  search("9876543210", rows => values.push(rows[0]));
  await vi.advanceTimersByTimeAsync(0);
  expect(values).toEqual([1, 2, 2, 3]);
});

it("aborts in-flight work and ignores late results even when the transport ignores abort", async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  const search = createSearch(async (term, s) => {
    signal = s;
    await new Promise(resolve => setTimeout(resolve, 50));
    return [term];
  });
  const received: string[][] = [];
  const cancel = search("old", rows => received.push(rows));
  await vi.advanceTimersByTimeAsync(90);
  cancel();
  expect(signal?.aborted).toBe(true);
  await vi.runAllTimersAsync();
  expect(received).toEqual([]);
});

it("uses normalized mobile keys, including formatted Indian and Devanagari numbers", () => {
  expect(customerTerm("+91 ९८७६५-४३२१०")).toBe("9876543210");
  expect(customerFilter("9876543210", false)).toContain("customer_key.eq.p:9876543210");
  expect(customerFilter("9876", false)).toContain("customer_key.ilike.%9876%");
  expect(customerFilter("ravi", false)).toBe("name.ilike.%ravi%");
  expect(customerFilter("ravi", true)).toContain("address.ilike.%ravi%");
});

it("retries failures rather than caching an empty result", async () => {
  vi.useFakeTimers();
  let calls = 0;
  const search = createSearch(async () => {
    if (++calls === 1) throw new Error("offline");
    return ["recovered"];
  });
  const results: string[] = [];
  for (let i = 0; i < 2; i++) {
    search("part", (rows, error) => results.push(error ?? rows[0]));
    await vi.runAllTimersAsync();
  }
  expect(results).toEqual(["Search failed. Please retry.", "recovered"]);
});

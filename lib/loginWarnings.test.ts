import { expect, it } from "vitest";
import { recentFailures } from "./loginWarnings";

it("ignores expired, future and invalid login timestamps", () => {
  const now = 100_000_000;
  const read = (value: string) => recentFailures({ getItem: () => value }, now);
  expect(read(JSON.stringify([1, now - 1, now + 1000, "bad"]))).toEqual([now - 1]);
  expect(read("invalid")).toEqual([]);
  expect(read(JSON.stringify(Array(80).fill(now)))).toHaveLength(50);
});

import { expect, it } from "vitest";
import { partNumberIssues } from "./partNumbers";

it("checks normalized numbers on active stock only", () => {
  const items = ["A-1", "a1", null, "---", "B", "b"].map((part_number, id) => ({ id, part_number, active: id !== 5 }));
  expect(partNumberIssues(items)).toEqual({ missing: new Set([2, 3]), repeated: new Set([0, 1]) });
});

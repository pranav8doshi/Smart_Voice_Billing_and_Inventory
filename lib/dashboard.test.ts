import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SalesCharts, StockHealth } from "@/components/DashboardCharts";
import { salesReport } from "./dashboard";

const daily = Array.from({ length: 60 }, (_, i) => ({
  day: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
  sales: 0, bills: 0, cash: 0, upi: 0, credit: 0,
}));

it("compares non-overlapping periods and separates billed modes", () => {
  const rows = daily.slice();
  rows[52] = { ...rows[52], sales: 100, bills: 1, cash: 100 };
  rows[59] = { ...rows[59], sales: 125.5, bills: 2, cash: 100, upi: 20.5, credit: 5 };
  const week = salesReport(rows, daily[0].day, 7);
  expect(week).toMatchObject({ sales: 125.5, average: 62.75, bills: 2, change: 25.5 });
  expect(week.modes.map(m => m.amount)).toEqual([100, 20.5, 5]);
  expect(salesReport(rows, daily[52].day, 7).change).toBeNull();
  expect(salesReport(rows, daily[0].day, 30)).toMatchObject({ sales: 225.5, change: null });
});

it("renders empty stock and zero-sales days without invalid values", () => {
  const html = renderToStaticMarkup(createElement(SalesCharts, { data: {
    daily, first_day: null, products: 0, missing_cost: 0, accounts: { customers: 0, advance: 0, due: 0 },
  }})) + renderToStaticMarkup(createElement(StockHealth, { products: 0, low: 0, out: 0 }));
  expect(html).toContain("No billed sales");
  expect(html).not.toMatch(/NaN|Infinity/);
});

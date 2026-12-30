export type Day = { day: string; bills: number; sales: number; cash: number; upi: number; credit: number };
export type Insights = {
  daily: Day[];
  first_day: string | null;
  accounts: { due: number; advance: number; customers: number };
  products: number;
  missing_cost: number;
};

export function salesReport(daily: Day[], firstDay: string | null, days: 7 | 30) {
  const current = daily.slice(-days);
  const prior = daily.slice(-2 * days, -days);
  const sum = (key: "sales" | "cash" | "upi" | "credit", rows = current) =>
    rows.reduce((total, row) => total + Math.round(row[key] * 100), 0) / 100;
  const sales = sum("sales");
  const bills = current.reduce((total, row) => total + row.bills, 0);
  const previous = sum("sales", prior);
  const comparable = firstDay && prior.length === days && prior[0].day >= firstDay && previous > 0;
  return {
    current, sales, bills, average: bills ? sales / bills : 0,
    change: comparable ? Math.round((sales - previous) / previous * 1000) / 10 : null,
    peak: Math.max(0, ...current.map(row => row.sales)),
    modes: [
      { label: "Cash", amount: sum("cash"), color: "bg-emerald-600" },
      { label: "UPI", amount: sum("upi"), color: "bg-sky-600" },
      { label: "Credit", amount: sum("credit"), color: "bg-violet-500" },
    ],
  };
}

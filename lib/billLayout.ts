import { balanceLabel, paymentSummary } from "./payments";
import { discountFor } from "./billEdit";
import { SHOP_ADDRESS, SHOP_NAME, SHOP_PHONE, SHOP_TAGLINE } from "./config";

type Line = {
  item_id?: number | null; model_text?: string | null;
  id: number; description: string; qty: number; unit_price: number; line_total: number;
  part_number?: string | null; mrp?: number | null; discount_pct?: number | null;
  items: { brand?: string; qty?: number; part_number: string | null; mrp: number | null; vehicle_models: string[] | null } | null;
};
export type Bill = {
  revision?: number; customer_id?: number | null;
  id: number; total: number; payment_mode: string; created_at: string;
  bill_no?: number | null; bill_date?: string | null;
  customer_name: string | null; customer_phone: string | null; customer_address?: string | null;
  items_total?: number | null; pkg_fwd?: number | null; scheme?: number | null; round_off?: number | null;
  previous_balance?: number | null; received?: number | null; balance_after?: number | null;
  bill_items: Line[];
};

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const WIDTH = 540;
export const HEIGHT = 784;
export type Label = { text: string; x: number; y: number; size: number; bold: boolean; width: number };
export type Box = { x: number; y: number; w: number; h: number; fill: string };
export type Sheet = { labels: Label[]; boxes: Box[] };
type Measure = (text: string, size: number, bold: boolean) => number;

export function wrap(value: string, width: number, measure: Measure, size = 10, bold = false) {
  const result: string[] = [];
  let line = "";
  for (const word of value.trim().split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (measure(next, size, bold) <= width) {
      line = next;
      continue;
    }
    if (line) result.push(line);
    line = "";
    for (const char of word) {
      if (measure(line + char, size, bold) > width) {
        result.push(line);
        line = "";
      }
      line += char;
    }
  }
  return [...result, line];
}

// Coordinates are in points. The same sheets drive preview, print and file sharing.
export function billLayout(bill: Bill, measure: Measure): Sheet[] {
  const lines = bill.bill_items.map((l) => {
    const mrp = l.mrp ?? l.items?.mrp ?? null;
    const rate = Number(l.unit_price);
    const disc = l.discount_pct ?? discountFor(mrp ?? 0, rate);
    return {
      ...l,
      partCode: l.part_number ?? l.items?.part_number ?? "",
      model: l.model_text ?? l.items?.vehicle_models?.join(", ") ?? "",
      mrpShown: mrp ?? rate,
      disc,
      amount: Number(l.line_total),
    };
  });

  // Keep every adjustment visible on the customer bill, including zero amounts.
  const gross = Number(bill.items_total ?? lines.reduce((s, l) => s + l.amount, 0));
  const pkg = Number(bill.pkg_fwd ?? 0);
  const scheme = Number(bill.scheme ?? 0);
  const roundOff = Number(bill.round_off ?? 0);
  const thisBill = Number(bill.total);
  const previous = Number(bill.previous_balance ?? 0);
  // Legacy bills without a recorded payment used the payment mode to imply full payment.
  const savedReceived = bill.received ?? (bill.payment_mode === "credit" ? 0 : thisBill);
  const { payable, received, balanceAfter } = paymentSummary(previous, thisBill, String(savedReceived));
  const balance = Number(bill.balance_after ?? balanceAfter);

  const date = new Date(bill.bill_date ? `${bill.bill_date}T00:00:00` : bill.created_at)
    .toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
  const totalQty = lines.reduce((s, l) => s + l.qty, 0);
  const customer = wrap(bill.customer_name || "Walk-in customer", 348, measure, 12, true);
  const details = [
    ...(bill.customer_address ? wrap(bill.customer_address, 348, measure) : []),
    ...(bill.customer_phone ? ["Mobile: " + bill.customer_phone] : []),
  ];
  const shopHeight = SHOP_TAGLINE ? 67 : 54;
  const tableTop = shopHeight + 33 + customer.length * 16 + details.length * 14;
  const headerHeight = 23;
  const rowLeading = 14;
  const bodyTop = tableTop + headerHeight;
  const summaryTop = HEIGHT - 218;
  const continuationBottom = HEIGHT - 24;
  const edges = [0, 23, 117, 237, 321, 354, 422, 466, WIDTH];
  const headings = ["#", "PART NO.", "PART NAME", "MODEL", "QTY", "MRP", "DISC %", "AMOUNT"];
  const widths = headings.map((_, i) => edges[i + 1] - edges[i] - 8);
  const rows = lines.map((l, i) => {
    const cells = [[String(i + 1)], wrap(l.partCode, widths[1], measure),
      wrap(l.description.toUpperCase(), widths[2], measure),
      wrap(l.model.toUpperCase() || "—", widths[3], measure),
      [String(l.qty)], [money(l.mrpShown)], [money(l.disc)], [money(l.amount)]];
    return cells;
  });

  // Leave room for the entire summary and signatures on the last sheet.
  // A long model list can continue on the next sheet without repeating its amount.
  const groups: { cells: string[][]; height: number }[][] = [[]];
  let remaining = continuationBottom - bodyTop;
  const maxLines = Math.floor((summaryTop - bodyTop - 8) / rowLeading);
  if (maxLines < 1) throw new Error("Customer details exceed A4 page height");
  rows.forEach((cells, index) => {
    const count = Math.max(...cells.map(cell => cell.length));
    for (let offset = 0; offset < count; offset += maxLines) {
      const height = 8 + Math.min(maxLines, count - offset) * rowLeading;
      const last = index === rows.length - 1 && offset + maxLines >= count;
      if (height + (last ? continuationBottom - summaryTop : 0) > remaining) {
        groups.push([]);
        remaining = continuationBottom - bodyTop;
      }
      groups[groups.length - 1].push({ cells: cells.map(cell => cell.slice(offset, offset + maxLines)), height });
      remaining -= height;
    }
  });

  // Avoid leaving just one item above the totals when a bill spills over.
  if (groups.length > 1) {
    const previousPage = groups[groups.length - 2];
    const lastPage = groups[groups.length - 1];
    let space = remaining - (continuationBottom - summaryTop);
    while (previousPage.length > 1 && lastPage.length < 5) {
      const row = previousPage[previousPage.length - 1];
      if (row.height > space) break;
      lastPage.unshift(row);
      previousPage.pop();
      space -= row.height;
    }
  }

  return groups.map((group, page) => {
    const labels: Label[] = [];
    const boxes: Box[] = [];
    const ink = "#172438";
    const rule = "#aab5c2";
    const tint = "#edf2f6";
    function box(x: number, y: number, w: number, h: number, fill = ink) {
      boxes.push({ x, y, w, h, fill });
    }
    function put(text: string, x: number, y: number, size = 10, bold = false,
      align: "left" | "center" | "right" = "left", limit = WIDTH) {
      if (!text) return;
      const natural = measure(text, size, bold);
      const width = Math.min(natural, limit);
      labels.push({ text, y, bold, width, size: size * (width / (natural || 1)),
        x: x - (align === "right" ? width : align === "center" ? width / 2 : 0) });
    }
    const final = page === groups.length - 1;
    const bottom = final ? summaryTop : continuationBottom;
    put(SHOP_NAME.toUpperCase(), WIDTH / 2, 25, 20, true, "center");
    put("Ph: " + SHOP_PHONE, WIDTH / 2, 43, 11, false, "center");
    if (SHOP_TAGLINE) put(SHOP_TAGLINE, WIDTH / 2, 57, 10, false, "center");
    box(0, shopHeight, WIDTH, 0.8);
    put("BILL TO", 10, shopHeight + 15, 9, true);
    customer.forEach((s, i) => put(s, 10, shopHeight + 31 + i * 16, 12, true));
    details.forEach((s, i) => put(s, 10, shopHeight + 30 + customer.length * 16 + i * 14));
    ["Bill No", "Date", "Page"].forEach((key, i) => {
      put(key, 392, shopHeight + 15 + i * 13);
      put([String(bill.bill_no ?? bill.id), date, (page + 1) + " / " + groups.length][i],
        WIDTH - 10, shopHeight + 15 + i * 13, 10, true, "right", 95);
    });
    function cell(text: string, i: number, y: number, header = false) {
      const center = i === 0 || i === 4;
      const x = center ? (edges[i] + edges[i + 1]) / 2 : i > 4 ? edges[i + 1] - 4 : edges[i] + 4;
      put(text, x, y, header ? 9 : 10, header, center ? "center" : i > 4 ? "right" : "left", widths[i]);
    }
    box(0, tableTop, WIDTH, headerHeight, tint);
    box(0, tableTop, WIDTH, 0.8);
    box(0, bodyTop, WIDTH, 0.8);
    headings.forEach((s, i) => cell(s, i, tableTop + 15, true));
    edges.slice(1, -1).forEach(x => box(x, tableTop, 0.5, bottom - tableTop, rule));
    let y = bodyTop;
    for (const row of group) {
      row.cells.forEach((column, i) => column.forEach((s, j) => cell(s, i, y + 15 + j * rowLeading)));
      y += row.height;
      box(0, y, WIDTH, 0.4, rule);
    }
    box(0, bottom, WIDTH, 0.8);
    if (final) {
      const summary = (x: number, title: string, entries: string[][]) => {
        put(title, x, bottom + 16, 9, true, "left", 245);
        entries.forEach(([key, value], i) => {
          const total = i === entries.length - 1;
          const baseline = bottom + 33 + i * 16 + (total ? 7 : 0);
          if (total) box(x - 4, baseline - 17, 253, 25, tint);
          put(key, x, baseline, total ? 13 : 10, total);
          put(value, x + 245, baseline, total ? 13 : 10, total, "right", 137);
        });
      };
      box(WIDTH / 2, bottom, 0.5, 120, rule);
      summary(12, "BILL BREAKDOWN     ·     Items: " + lines.length + "     Qty: " + totalQty, [
        ["Gross Amount", money(gross)], ["Pkg.&Fwd.", money(pkg)],
        ["Scheme", (scheme > 0 ? "- " : "") + money(scheme)],
        ["Round Off", (roundOff > 0 ? "+" : "") + money(roundOff)], ["Bill Total", "₹ " + money(thisBill)],
      ]);
      summary(282, "PAYMENT SUMMARY", [
        ["Previous Balance", money(previous)], ["Current Bill Total", money(thisBill)],
        ["Total Payable", "₹ " + money(payable)], ["Amount Received", "₹ " + money(Number(received))],
        [balanceLabel(balance), "₹ " + money(Math.abs(balance))],
      ]);
      box(0, bottom + 120, WIDTH, 0.6, rule);
      box(12, HEIGHT - 58, 110, 0.6, rule);
      box(WIDTH - 122, HEIGHT - 58, 110, 0.6, rule);
      put("Customer Sign", 12, HEIGHT - 46);
      put("For " + SHOP_NAME, WIDTH - 12, HEIGHT - 46, 10, true, "right");
      box(0, HEIGHT - 36, WIDTH, 0.6, rule);
      put("Thank you! Visit again.", WIDTH / 2, HEIGHT - 22, 10, true, "center");
      put("Address: " + SHOP_ADDRESS, WIDTH / 2, HEIGHT - 9, 10, false, "center", WIDTH - 16);
    } else {
      put("Continued on next page", WIDTH - 10, HEIGHT - 9, 10, false, "right");
    }
    box(0, 0, WIDTH, 1);
    box(0, HEIGHT - 1, WIDTH, 1);
    box(0, 0, 1, HEIGHT);
    box(WIDTH - 1, 0, 1, HEIGHT);
    return { labels, boxes };
  });
}

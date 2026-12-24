import { WIDTH, HEIGHT, wrap, type Sheet } from "./billLayout";
import { SHOP_ADDRESS, SHOP_NAME, SHOP_PHONE } from "./config";
import { description, directoryRows, statement, type Account, type Kind, type Ledger, type Receipt } from "./accounts";
import { formatDate, rupees } from "./format";

export type AccountDocument = { title: string; sheets: Sheet[] };
type Table = {
  heading: string; detail: string; columns: string[]; widths: number[];
  numeric: number; rows: string[][]; footer: string;
};

function table({ heading, detail, columns, widths, numeric, rows, footer }: Table) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  function measure(text: string, size: number, bold: boolean) {
    ctx.font = (bold ? "bold " : "") + size + "px Arial, sans-serif";
    return ctx.measureText(text).width;
  }
  const pages: Sheet[] = [];
  let y = 0;
  let page: Sheet;
  function put(text: string, x: number, baseline: number, size: number, bold: boolean, max: number, right = false) {
    if (!text) return;
    const natural = measure(text, size, bold);
    const width = Math.min(max, natural);
    page.labels.push({ text, x: right ? x - width : x, y: baseline, size: size * (width / natural), bold, width });
  }
  function line(height = 0.5, fill = "#cbd5e1") {
    page.boxes.push({ x: 0, y, w: WIDTH, h: height, fill });
  }
  function row(cells: string[][], header = false) {
    const height = 10 + Math.max(...cells.map(c => c.length)) * 14;
    if (header) line(height, "#e2edea");
    let x = 0;
    cells.forEach((lines, i) => {
      const right = i >= numeric;
      lines.forEach((text, j) => put(text, right ? x + widths[i] - 5 : x + 5, y + 15 + 14 * j,
        10, header, widths[i] - 10, right));
      x += widths[i];
    });
    y += height;
    line();
  }
  function start() {
    page = { labels: [], boxes: [] };
    pages.push(page);
    put(SHOP_NAME, 0, 21, 19, true, 320);
    put("Ph: " + SHOP_PHONE, WIDTH, 21, 11, false, 190, true);
    y = 34;
    line(1.4, "#047857");
    put(heading, 0, 57, 14, true, WIDTH);
    put(detail, 0, 76, 10, false, WIDTH);
    y = 91;
    row(columns.map(c => [c]), true);
  }
  start();
  for (const cells of rows) {
    const lines = cells.map((cell, i) => i >= numeric ? [cell] : wrap(cell, widths[i] - 10, measure));
    const count = Math.max(...lines.map(c => c.length));
    for (let pos = 0; pos < count; pos += 39) {
      if (y + 10 + 14 * Math.min(39, count - pos) > HEIGHT - 80) start();
      row(lines.map(c => c.slice(pos, pos + 39)));
    }
  }
  put(footer, WIDTH, y + 24, 12, true, WIDTH, true);
  pages.forEach((sheet, i) => {
    page = sheet;
    y = HEIGHT - 28;
    line();
    put(SHOP_ADDRESS, 0, HEIGHT - 10, 9, false, 415);
    put("Page " + (i + 1) + " of " + pages.length, WIDTH, HEIGHT - 10, 9, true, 115, true);
  });
  return pages;
}

export function directoryDocument(accounts: Account[]): AccountDocument {
  const title = accounts[0].kind === "customer" ? "Customers" : "Suppliers";
  const [fields, ...data] = directoryRows(accounts);
  return { title, sheets: table({
    heading: title, detail: accounts.length + " accounts · " + formatDate(new Date()),
    widths: [130, 82, 149, 80, 99],
    numeric: 4, columns: fields.map(String),
    rows: data.map(r => r.map(String)), footer: accounts[0].kind === "supplier"
      ? "Total purchased  " + rupees(accounts.reduce((sum, a) => sum + (a.total_purchased ?? 0), 0))
      : "Net balance  " + rupees(accounts.reduce((sum, a) => sum + a.balance, 0)),
  }) };
}

export function statementDocument(accounts: Ledger[], from: string, to: string): AccountDocument {
  const title = accounts[0].kind === "customer" ? "Customer statement" : "Supplier statement";
  return { title, sheets: accounts.flatMap(a => {
    const { opening, rows, closing, purchased } = statement(a, from, to);
    const header = {
      heading: title + " · " + a.name,
      detail: [a.phone, (formatDate(from) || "Beginning") + " – " + (formatDate(to) || "Latest"), a.address].filter(Boolean).join(" · "),
    };
    if (a.kind === "supplier") return table({
      ...header, columns: ["Date", "Invoice", "Purchase amount"], widths: [98, 296, 146], numeric: 2,
      rows: rows.map(e => [formatDate(e.day), description(e), rupees(e.charge)]),
      footer: "Total purchased  " + rupees(purchased),
    });
    return table({
      ...header, columns: ["Date", "Particulars", "Bill", "Received", "Balance"],
      widths: [70, 194, 89, 89, 98], numeric: 2,
      rows: [["", "Opening balance", "", "", rupees(opening)],
        ...rows.map(e => [formatDate(e.day), description(e), e.category === "Payment" ? "" : rupees(e.charge),
          e.historical ? "" : rupees(e.paid), rupees(e.balance)])],
      footer: (closing < 0 ? "Advance" : "Balance due") + "  " + rupees(Math.abs(closing)),
    });
  }) };
}

export function receiptDocument(kind: Kind, payment: Receipt): AccountDocument {
  const title = (kind === "customer" ? "Payment receipt " : "Payment voucher ") + payment.id;
  return { title, sheets: table({
    heading: title, detail: formatDate(payment.created_at),
    columns: ["Particulars", "Details"], widths: [160, 380], numeric: 2,
    rows: [[kind === "customer" ? "Received from" : "Paid to", payment.account_name],
      ["Payment method", payment.method], ["Amount", rupees(payment.amount)],
      ["Note", payment.note || "—"]],
    footer: (payment.balance_after < 0 ? "Advance" : "Remaining balance") + "  " + rupees(Math.abs(payment.balance_after)),
  }) };
}

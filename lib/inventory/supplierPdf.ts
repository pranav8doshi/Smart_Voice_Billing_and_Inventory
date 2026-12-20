import { getDocumentProxy } from "unpdf";
import { buyingPrice } from "@/lib/payments";
import type { ScannedLine } from "@/lib/matching/purchase";

type Cell = { x: number; y: number; text: string };
type Row = Cell[];
type Layout = "agency" | "ns" | "shiva";

function text(row: Row, from = -Infinity, to = Infinity) {
  return row.filter(c => c.x >= from && c.x < to).map(c => c.text).join(" ").replace(/\s+/g, " ").trim();
}

function number(value: string) {
  return /^\d[\d,]*(?:\.\d{1,2})?$/.test(value) ? Number(value.replaceAll(",", "")) : NaN;
}

function date(value: string) {
  const [day, month, year] = value.toLowerCase().split("-");
  const m = Number(month) || "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(month) + 1;
  const iso = [year.length === 2 ? "20" + year : year, String(m).padStart(2, "0"), day.padStart(2, "0")].join("-");
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(iso) ? iso : "";
}

function metadata(content: string, header: string) {
  let layout: Layout;
  let supplier_name: string;
  let match: RegExpMatchArray | null;
  if (/SHIV AUTO AGENCY/i.test(content) && /[PB]\/N.*Description Of Goods.*Billed.*Price.*Disc.*Taxable/i.test(header)) {
    layout = "agency";
    supplier_name = "SHIV AUTO AGENCY";
    match = content.match(/Invoice No\.?\s*:\s*(\S+)\s+Invoice Date\s*:\s*(\d+-\d+-\d{4})/i);
  } else if (/NEW SHIV AUTOMOBILE/i.test(content) && /HSN.*Part No.*Quantity.*Rate.*Disc/i.test(header)) {
    layout = "ns";
    supplier_name = "NEW SHIV AUTOMOBILE (CTC)";
    match = content.match(/\b(NS\/[\d/]+)\s+(\d+-[a-z]{3}-\d{2,4})\b/i);
  } else if (/ESTIMATE/i.test(content) && /Part No.*Description of Goods.*Qty.*Unit.*List Price.*Discount.*Price.*Amount/i.test(header)) {
    // The supplier is omitted on these estimates. Party Details identifies the buyer.
    layout = "shiva";
    supplier_name = "Shiva Sales";
    match = content.match(/Est No\.?\s*:\s*(\S+)\s+Est Date\s*:\s*(\d+-\d+-\d{4})/i);
  } else return null;
  if (!match) return null;
  const invoice_date = date(match[2]);
  return invoice_date ? { layout, supplier_name, invoice_no: match[1], invoice_date } : null;
}

/** Only import a complete, reconciled table. PDF text can join neighbouring
 * columns (e.g. "455.00 38.00") or leave the entire part-number cell blank. */
export function parseSupplierRows(rows: Row[]) {
  const table = rows.findIndex(row => /Description of Goods/i.test(text(row)));
  if (table < 0) return null;
  const header = rows[table];
  const info = metadata(rows.slice(0, table).map(row => text(row)).join("\n"), text(header));
  if (!info) return null;
  const { layout, ...bill } = info;
  const x = (re: RegExp) => header.find(c => re.test(c.text))?.x ?? NaN;
  const descX = x(/Description/i) - (layout === "ns" ? 8 : 2);
  const qtyX = x(/Billed|Quantity|Qty/i) - 16;
  const descEnd = layout === "shiva" ? qtyX : x(/HSN/i) - 8;
  const partX = x(/Part No|[PB]\/N/i) - (layout === "ns" ? 10 : 9);
  if (![descX, qtyX, descEnd, partX].every(Number.isFinite)) return null;
  const lines: ScannedLine[] = [];
  let totalQty = NaN;
  let bill_total = NaN;
  let tax = 0;
  let taxable = 0;
  for (const row of rows.slice(table + 1)) {
    const raw = text(row);
    const last = number(row[row.length - 1].text);
    if ((layout === "agency" && /Grand Total/i.test(raw)) ||
        (layout === "shiva" && /Bill Total/i.test(raw)) ||
        (layout === "ns" && /^Total\s/i.test(raw))) {
      bill_total = last;
      if (layout !== "agency") totalQty = number(raw.match(/(?:^Total\s+|^)([\d,.]+)\s+\w+/i)?.[1] ?? "");
      break;
    }
    if (/^(?:OUTPUT )?[CSI]GST\b/i.test(raw)) {
      tax += last;
      continue;
    }
    if (layout === "agency" && /^[\d,.]+\s+[\d,.]+$/.test(raw)) {
      totalQty = number(row[0].text);
      continue;
    }
    const serial = row[0].text.match(/^(\d+)[.)]?$/);
    if (!serial || row[0].x >= Math.min(descX, partX)) {
      if (lines.length && row.every(c => c.x >= descX && c.x < descEnd) && !/round|total|gst/i.test(raw)) {
        const prev = lines[lines.length - 1];
        prev.description += " " + raw;
        prev.line_text += " " + raw;
      }
      continue;
    }
    if (Number(serial[1]) !== lines.length + 1) return null;
    const part_number = text(row, partX, layout === "ns" ? qtyX : descX);
    const description = text(row, descX, descEnd);
    // Qty, unit, list/rate, optional "per", discount, optional net price, amount.
    const fields = text(row, qtyX).match(/^([\d,.]+)\s+\S+\s+([\d,.]+)\s+(?:[a-z.]+\s+)?([\d.]+)\s*%\s+(?:([\d,.]+)\s+)?([\d,.]+)$/i);
    if (!fields || !description) return null;
    const qty = number(fields[1]);
    const mrp = number(fields[2]);
    const discount_pct = number(fields[3]);
    const amount = number(fields[5]);
    const cost = buyingPrice(String(mrp), String(discount_pct));
    if (!cost || !Number.isSafeInteger(qty) || qty < 1 || qty > 100000 || mrp <= 0 || !Number.isFinite(amount)) return null;
    const rate = Number(cost);
    if (layout === "shiva" && number(fields[4]) !== rate) return null;
    // Agency amounts exclude GST, while Price already includes it.
    const gst = layout === "agency" ? number(text(row, descEnd, qtyX).match(/([\d.]+)\s*%/)?.[1] ?? "") : 0;
    if (!Number.isFinite(gst) || Math.abs(amount * (1 + gst / 100) - rate * qty) > 0.02) return null;
    taxable += amount;
    lines.push({ line_text: raw, part_number, description, brand: "", qty, mrp, discount_pct, rate, amount,
      item_id: 0, alternatives: [], confidence: "high" });
  }
  if (!lines.length || lines.reduce((s, l) => s + l.qty, 0) !== totalQty ||
      !Number.isFinite(bill_total + tax) || Math.abs(taxable + tax - bill_total) > 0.51) return null;
  return { ...bill, bill_total, lines, model_used: "pdf:" + layout };
}

export async function readSupplierPdf(data: Uint8Array) {
  const started = Date.now();
  // PDF.js may transfer its input buffer. Preserve the original for the AI fallback.
  const doc = await getDocumentProxy(data.slice());
  try {
    if (doc.numPages !== 1) return null;
    const page = await doc.getPage(1);
    const { items } = await page.getTextContent();
    const cells: Cell[] = [];
    for (const item of items) {
      if ("str" in item && item.str.trim()) cells.push({ x: item.transform[4], y: item.transform[5], text: item.str.trim() });
    }
    const rows: Row[] = [];
    for (const c of cells.sort((a, b) => b.y - a.y)) {
      const prev = rows[rows.length - 1];
      if (prev && prev[0].y - c.y <= 3.5) prev.push(c);
      else rows.push([c]);
    }
    const parsed = parseSupplierRows(rows.map(row => row.sort((a, b) => a.x - b.x)));
    return parsed && { ...parsed, latency_ms: Date.now() - started };
  } finally {
    await doc.loadingTask.destroy();
  }
}

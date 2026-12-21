import { getDocumentProxy } from "unpdf";
import { buyingPrice } from "@/lib/payments";
import { isoDate } from "@/lib/format";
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
  const [day, month, year] = value.toLowerCase().split(/[-/]/);
  const m = Number(month) || "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(month) + 1;
  return isoDate([day.padStart(2, "0"), String(m).padStart(2, "0"), year.length === 2 ? "20" + year : year].join("/"));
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
    // NS may apply the discount to the full line before rounding to paise.
    const lineDiscount = layout === "ns" && Math.abs(amount - mrp * qty * (1 - discount_pct / 100)) < 0.011;
    if (!Number.isFinite(gst) || (!lineDiscount && Math.abs(amount * (1 + gst / 100) - rate * qty) > 0.02)) return null;
    taxable += amount;
    lines.push({ line_text: raw, part_number, description, brand: "", qty, mrp, discount_pct, rate, amount,
      item_id: 0, alternatives: [], confidence: "high" });
  }
  if (!lines.length || lines.reduce((s, l) => s + l.qty, 0) !== totalQty ||
      !Number.isFinite(bill_total + tax) || Math.abs(taxable + tax - bill_total) > 0.51) return null;
  return { ...bill, bill_total, lines, model_used: "pdf:" + layout };
}

function sameAmount(a: number, b: number, tolerance = 0.005) {
  return Math.abs(a - b) <= tolerance + 1e-7;
}

// Both tables end each item with a fixed set of numeric columns, starting at HSN.
// Parse from the right so model numbers and sizes remain in the description.
function parseTaxTable(rows: string[], layout: "jain" | "kesari") {
  const jain = layout === "jain";
  const content = rows.join("\n");
  const invoice_no = content.match(jain ? /Invoice No\.?\s*:?\s*(\S+)/i : /Challan Number\s*:\s*(\S+)/i)?.[1];
  const printedDate = content.match(jain ? /Invoice Date\s*:?\s*(\d+-[a-z]{3}-\d{4})/i : /Challan Date\s*:\s*(\d+\/\d+\/\d{4})/i)?.[1];
  const invoice_date = printedDate && date(printedDate);
  const header = jain ? /Code Description HSN Qty Rate Disc.*Spl.*Taxable CGST SGST/i :
    /Description of HSN\/SAC Qty.*MRP Dis.*Taxable GST GST Amount/i;
  const start = rows.findIndex(s => header.test(s));
  if (!invoice_no || !invoice_date || start < 0) return null;

  const lines: ScannedLine[] = [];
  let units = 0, subtotal = 0, tax = 0, discounts = 0, totalQty = NaN;
  for (const raw of rows.slice(start + 1)) {
    if (jain && /Gross Amount/i.test(raw)) break;
    if (!/^\d+\s/.test(raw)) continue;
    const parts = raw.split(" ");
    if (!jain && parts.length === 5) {
      const [qty, disc, net, gst, gross] = parts.map(number);
      if (!sameAmount(disc, discounts) || !sameAmount(net, subtotal) ||
          !sameAmount(gst, tax) || !sameAmount(gross, subtotal + tax)) return null;
      totalQty = qty;
      break;
    }
    if (number(parts.shift()!) !== lines.length + 1) return null;
    const columns = parts.splice(jain ? -10 : -8);
    if (!/^\d{4,8}$/.test(columns[0])) return null;
    const [, qty, mrp, discount, ...values] = columns.map(number);
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 100000 || !(mrp > 0)) return null;
    let part_number, description, discount_pct, amount, rate;
    if (jain) {
      part_number = parts.shift();
      description = parts.join(" ");
      const [special, net, cgst, central, sgst, state] = values;
      // Spl. Disc. removes GST from the discounted list price. GST is then added back.
      const cost = buyingPrice(String(mrp), String(discount));
      if (!cost || !sameAmount((1 - special / 100) * (1 + (cgst + sgst) / 100), 1, 0.0001) ||
          !sameAmount(net, qty * mrp * (1 - discount / 100) * (1 - special / 100), 0.01) ||
          !sameAmount(central, net * cgst / 100, 0.01) || !sameAmount(state, net * sgst / 100, 0.01)) return null;
      discount_pct = discount;
      rate = Number(cost);
      amount = net + central + state;
      subtotal += net;
      tax += central + state;
    } else {
      const item = parts.join(" ").match(/^(.+?)\s+\(([^()]+)\)$/);
      if (!item) return null;
      [, description, part_number] = item;
      // Kesari prints the entire pre-tax discount in rupees, without a percentage.
      const [net, gst, gstAmount, gross] = values;
      if (!sameAmount((net + discount) * (1 + gst / 100), mrp * qty, 0.01 * qty + 0.01) ||
          !sameAmount(gstAmount, net * gst / 100, 0.011) || !sameAmount(net + gstAmount, gross)) return null;
      discount_pct = Math.round(discount * 10000 / (net + discount)) / 100;
      amount = gross;
      rate = Math.round(Math.round(gross * 100) / qty) / 100;
      subtotal += net;
      tax += gstAmount;
      discounts += discount;
    }
    if (!part_number || !description) return null;
    units += qty;
    lines.push({ line_text: raw, part_number, description, brand: "", qty, mrp, discount_pct, rate, amount,
      rate_from_amount: !jain, item_id: 0, alternatives: [], confidence: "high" });
  }
  const bill_total = number(content.match(jain ? /Total Amount\s+([\d,.]+)/i : /\bTotal\s*:\s*([\d,.]+)/i)?.[1] ?? "");
  if (!lines.length || !sameAmount(bill_total, subtotal + tax, 0.51)) return null;
  if (jain) {
    const gross = number(content.match(/Gross Amount\s+([\d,.]+)/i)?.[1] ?? "");
    if (!sameAmount(gross, subtotal, lines.length * 0.005)) return null;
  } else if (units !== totalQty) return null;
  return { supplier_name: jain ? "JAIN AUTO SPARES" : "KESARI AUTOMOTIVES",
    invoice_no, invoice_date, bill_total, lines, model_used: "pdf:" + layout };
}

export function parseSupplierPages(pages: Row[][]) {
  if (!pages[0]?.length) return null;
  const first = pages[0].map(row => text(row));
  const content = first.join("\n");
  if (/JAIN AUTO SPARES/i.test(content)) {
    // The export can include a trailing blank sheet.
    return pages.slice(1).some(p => p.length) ? null : parseTaxTable(first, "jain");
  }
  if (/KESARI AUTOMOTIVES/i.test(content) && /SALE CHALLAN/i.test(content)) {
    const bill = parseTaxTable(first, "kesari");
    if (!bill) return null;
    for (const page of pages.slice(1)) {
      const summary = page.map(row => text(row)).join("\n");
      if (!/HSN Wise Statistics/i.test(summary) || /Description of HSN/i.test(summary) ||
          summary.match(/Challan Number\s*:\s*(\S+)/i)?.[1] !== bill.invoice_no ||
          summary.match(/Challan Date\s*:\s*(\S+)/i)?.[1] !== content.match(/Challan Date\s*:\s*(\S+)/i)?.[1]) return null;
    }
    return bill;
  }
  if (pages.length === 1) return parseSupplierRows(pages[0]);
  const rows: Row[] = [];
  let invoice;
  for (const [i, page] of pages.entries()) {
    const header = page.findIndex(row => /Description of Goods/i.test(text(row)));
    if (header < 0) return null;
    const info = metadata(page.slice(0, header).map(row => text(row)).join("\n"), text(page[header]));
    if (info?.layout !== "ns" || (invoice && (invoice.invoice_no !== info.invoice_no ||
        invoice.invoice_date !== info.invoice_date))) return null;
    invoice = info;
    const end = page.findIndex(row => /^continued to page number/i.test(text(row)));
    if (i < pages.length - 1 && (end <= header || text(page[end]) !== "continued to page number " + (i + 2))) return null;
    if (i === pages.length - 1 && end !== -1) return null;
    rows.push(...page.slice(i ? header + 1 : 0, end === -1 ? undefined : end));
  }
  return parseSupplierRows(rows);
}

export async function readSupplierPdf(data: Uint8Array) {
  const started = Date.now();
  // PDF.js may transfer its input buffer. Preserve the original for the AI fallback.
  const doc = await getDocumentProxy(data.slice());
  try {
    const pages: Row[][] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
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
      pages.push(rows.map(row => row.sort((a, b) => a.x - b.x)));
    }
    const parsed = parseSupplierPages(pages);
    return parsed && { ...parsed, latency_ms: Date.now() - started };
  } finally {
    await doc.loadingTask.destroy();
  }
}

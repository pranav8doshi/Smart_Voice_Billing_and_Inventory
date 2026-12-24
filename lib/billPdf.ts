import { PageSizes, PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { HEIGHT, WIDTH, type Sheet } from "./billLayout";
import { SHOP_NAME } from "./config";

const color = (hex: string) => rgb(...([1, 3, 5].map(i =>
  parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]));

// Keep Latin text selectable. Use the device's shaped glyphs for scripts
// outside the built-in PDF fonts, including Marathi names and the rupee sign.
export async function billPdf(sheets: Sheet[], number: number | string, title = "Bill " + number) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(SHOP_NAME + " · " + title);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [width, height] = PageSizes.A4;
  const left = (width - WIDTH) / 2;
  const top = (height + HEIGHT) / 2;
  for (const sheet of sheets) {
    const page = pdf.addPage(PageSizes.A4);
    for (const { x, y, w, h, fill } of sheet.boxes) {
      page.drawRectangle({ x: left + x, y: top - y - h, width: w, height: h, color: color(fill) });
    }
    for (const label of sheet.labels) {
      const font = label.bold ? bold : normal;
      const { size, text } = label;
      let x = left + label.x;
      const y = top - label.y;
      let value = text;
      if (!/^[\x20-\x7e·—]+$/.test(text)) {
        const glyphs = text.startsWith("₹ ") ? "₹ " : text;
        value = text.slice(glyphs.length);
        const canvas = document.createElement("canvas");
        const scale = 5;
        canvas.width = Math.ceil((label.width + 4) * scale);
        canvas.height = Math.ceil(size * 2 * scale);
        const ctx = canvas.getContext("2d")!;
        ctx.scale(scale, scale);
        ctx.font = (label.bold ? "bold " : "") + size + "px Arial, sans-serif";
        ctx.fillStyle = "#172438";
        ctx.fillText(glyphs, 1, size * 1.4);
        const image = await pdf.embedPng(canvas.toDataURL());
        page.drawImage(image, { x: x - 1, y: y + size * 1.4 - canvas.height / scale,
          width: canvas.width / scale, height: canvas.height / scale });
        x += ctx.measureText(glyphs).width;
      }
      if (value) {
        const fit = (left + label.x + label.width - x) / font.widthOfTextAtSize(value, 1);
        page.drawText(value, { x, y, font, size: Math.min(size, fit), color: color("#172438") });
      }
    }
  }
  return new File([new Uint8Array(await pdf.save())], (SHOP_NAME + " " + title).replace(/[^a-z0-9]+/gi, "-") + ".pdf",
    { type: "application/pdf" });
}

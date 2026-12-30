import { expect, it } from "vitest";
import { billLayout, HEIGHT, WIDTH, type Bill } from "./billLayout";

function sample(count: number): Bill {
  return {
    id: 12, created_at: "2026-12-24", payment_mode: "cash", received: 0, total: count * 120,
    customer_name: "Sample customer", customer_phone: null,
    bill_items: Array.from({ length: count }, (_, id) => ({
      id, part_number: "PART-" + id, description: "Clutch cable", qty: 1, unit_price: 120, line_total: 120, items: null,
    })),
  };
}
const measure = (text: string, size: number) => text.length * size * 0.55;

it("prints the saved model and exact discount even when the net price was rounded", () => {
  const bill = sample(1);
  Object.assign(bill.bill_items[0], { model_text: "Shine", mrp: 1, discount_pct: 12.5, unit_price: 0.88, line_total: 0.88 });
  const text = billLayout(bill, measure)[0].labels.map(l => l.text);
  expect(text).toContain("SHINE");
  expect(text).toContain("12.50");
});

it.each(["cash", "upi", "credit"])("omits %s from customer bills while preserving amounts", payment_mode => {
  const bill = { ...sample(1), payment_mode, customer_name: null, received: 50 };
  const labels = billLayout(bill, measure)[0].labels.map(l => l.text);
  expect(labels.join(" ")).not.toMatch(/\b(cash|upi|credit)\b/i);
  expect(labels).toContain("PAYMENT SUMMARY");
  expect(labels[labels.indexOf("Amount Received") + 1]).toBe("₹ 50.00");
  expect(labels[labels.indexOf("Balance Due") + 1]).toBe("₹ 70.00");
});

it("retains the contact details and zero adjustments on one A4 sheet", () => {
  const pages = billLayout(sample(3), measure);
  expect(pages).toHaveLength(1);
  const text = pages[0].labels.map(l => l.text);
  expect(text.slice(0, 2)).toEqual(["VINOD AUTO PARTS", "Ph: 8087547750"]);
  expect(text.slice(-2)).toEqual(["Thank you! Visit again.", "Address: Near Market Yard Gate, Tuljapur Road, Barshi."]);
  for (const field of ["Pkg.&Fwd.", "Scheme", "Round Off"]) expect(text[text.indexOf(field) + 1]).toBe("0.00");
  expect(text).toContain("₹ 360.00");
});

it("repeats headings, keeps items in order and places totals only on the final sheet", () => {
  const bill = sample(87);
  bill.bill_items[0].description = "Long part description ".repeat(5);
  const pages = billLayout(bill, measure);
  expect(pages.length).toBeGreaterThan(2);
  pages.forEach(({ labels }, i) => {
    const text = labels.map(l => l.text);
    expect(text).toContain("PART NAME");
    expect(text).toContain((i + 1) + " / " + pages.length);
    expect(text.includes("Bill Total")).toBe(i === pages.length - 1);
    expect(text.includes("Customer Sign")).toBe(i === pages.length - 1);
    expect(labels.every(l => l.x >= 0 && l.x + l.width <= WIDTH && l.y > 0 && l.y < HEIGHT)).toBe(true);
  });
  expect(pages.flatMap(p => p.labels.map(l => l.text)).filter(t => t.startsWith("PART-")))
    .toEqual(bill.bill_items.map(l => l.part_number));
});

/** Branded purchase order PDF (real document layout with pdf-lib, not a screenshot). */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { Tx } from '@/core/db';
import { formatMinor } from '@/modules/profit/money';
import { q } from './qty';
import { display } from './units';

const NAVY = rgb(0x0a / 255, 0x0f / 255, 0x1c / 255), BLUE = rgb(0, 0xb4 / 255, 1), GREY = rgb(0.4, 0.45, 0.5);
// Standard PDF fonts only encode WinAnsi; replace anything else so supplier names never break the document.
const safe = (s: unknown) => String(s ?? '').replace(/[—–]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

export async function purchaseOrderPdf(tx: Tx, brandId: string, poId: string): Promise<{ bytes: Uint8Array; number: string } | null> {
  const [po] = await tx`select p.*, p.order_date::text od, p.expected_dispatch::text ed, p.expected_delivery::text eta, s.name supplier, s.contact_name, s.phone, s.email, s.city, w.name wh, w.city whcity, b.name brand
    from supply.purchase_orders p join supply.suppliers s on s.id = p.supplier_id join supply.warehouses w on w.id = p.destination_warehouse_id join core.brands b on b.id = p.brand_id where p.id = ${poId} and p.brand_id = ${brandId}`;
  if (!po) return null;
  const lines = await tx`select l.*, l.qty_ordered::text qo, i.sku, i.name, i.base_unit from supply.purchase_order_lines l join supply.items i on i.id = l.item_id where l.purchase_order_id = ${poId} order by line_no`;
  const cur = po.currency as string;
  const doc = await PDFDocument.create();
  doc.setTitle(`Purchase order ${po.number}`); doc.setProducer('Madvert Supply'); doc.setCreator('Madvert ERP');
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([595, 842]); let y = 800;
  const text = (s: string, x: number, size = 10, f = font, color = NAVY) => page.drawText(safe(s), { x, y, size, font: f, color });
  const right = (s: string, x: number, size = 10, f = font) => page.drawText(safe(s), { x: x - f.widthOfTextAtSize(safe(s), size), y, size, font: f, color: NAVY });
  page.drawRectangle({ x: 0, y: 812, width: 595, height: 30, color: NAVY });
  page.drawText('MADVERT SUPPLY', { x: 40, y: 822, size: 11, font: bold, color: BLUE });
  page.drawText(safe(po.brand), { x: 555 - font.widthOfTextAtSize(safe(po.brand), 10), y: 822, size: 10, font, color: rgb(1, 1, 1) });
  y = 780; text('PURCHASE ORDER', 40, 18, bold); right(po.number, 555, 14, bold);
  y -= 18; text(`Order date ${po.od}`, 40, 10, font, GREY); right(`Status: ${String(po.status).replace(/_/g, ' ')}`, 555, 10);
  y -= 30; text('Supplier', 40, 9, bold, GREY); text('Deliver to', 320, 9, bold, GREY);
  y -= 14; text(po.supplier, 40, 11, bold); text(po.wh, 320, 11, bold);
  y -= 14; text([po.contact_name, po.phone].filter(Boolean).join(' · ') || ' ', 40); text(po.whcity ?? '', 320);
  y -= 14; text([po.email, po.city].filter(Boolean).join(' · ') || ' ', 40);
  y -= 24; text(`Expected dispatch: ${po.ed ?? 'to be confirmed'}    Expected delivery: ${po.eta ?? 'to be confirmed'}    Payment terms: ${po.payment_terms_days ?? '-'} days`, 40, 9);
  y -= 26;
  page.drawRectangle({ x: 40, y: y - 4, width: 515, height: 18, color: NAVY });
  page.drawText('#', { x: 46, y, size: 9, font: bold, color: rgb(1, 1, 1) });
  for (const [l, x] of [['Item', 66], ['Quantity', 300]] as const) page.drawText(l, { x, y, size: 9, font: bold, color: rgb(1, 1, 1) });
  for (const [l, x] of [['Unit price', 450], ['Amount', 549]] as const) page.drawText(l, { x: x - bold.widthOfTextAtSize(l, 9), y, size: 9, font: bold, color: rgb(1, 1, 1) });
  y -= 20;
  for (const l of lines) {
    if (y < 120) { page = doc.addPage([595, 842]); y = 800; }
    const perUnit = Number(l.line_total_minor) / Number(l.order_unit_qty);
    text(String(l.line_no), 46, 9); text(`${l.sku}  ${l.name}`.slice(0, 48), 66, 9);
    text(`${Number(l.order_unit_qty).toLocaleString('en-US')} ${l.order_unit}  (${display(q(l.qo), l.base_unit)})`, 300, 9);
    right(`${formatMinor(Math.round(perUnit), cur, { symbol: false })} / ${l.order_unit}`, 450, 9); right(formatMinor(Number(l.line_total_minor), cur, { symbol: false }), 549, 9);
    y -= 16; page.drawLine({ start: { x: 40, y: y + 10 }, end: { x: 555, y: y + 10 }, thickness: 0.3, color: rgb(0.85, 0.87, 0.9) });
  }
  y -= 6;
  const tot = (label: string, v: number, b = false) => { right(label, 450, 10, b ? bold : font); right(formatMinor(v, cur), 549, 10, b ? bold : font); y -= 15; };
  tot('Subtotal', Number(po.subtotal_minor));
  if (Number(po.discount_minor)) tot('Discount', -Number(po.discount_minor));
  if (Number(po.tax_minor)) tot('Tax', Number(po.tax_minor));
  if (Number(po.transport_minor)) tot('Transport', Number(po.transport_minor));
  tot(`Total (${cur})`, Number(po.total_minor), true);
  if (Number(po.advance_minor)) tot('Advance requested', Number(po.advance_minor));
  y -= 10;
  if (po.quality_requirements) { text('Quality requirements', 40, 9, bold, GREY); y -= 13; text(String(po.quality_requirements).slice(0, 110), 40, 9); y -= 18; }
  if (po.notes) { text('Notes', 40, 9, bold, GREY); y -= 13; text(String(po.notes).slice(0, 110), 40, 9); y -= 18; }
  y = 60; text('This purchase order is a commitment to buy, not a payment or proof of payment. Please confirm quantities and dates in writing.', 40, 8, font, GREY);
  y = 48; text(po.approved_at ? `Approved ${new Date(po.approved_at).toISOString().slice(0, 10)}` : 'NOT YET APPROVED: do not send to the supplier', 40, 8, bold, po.approved_at ? GREY : rgb(0.7, 0.1, 0.1));
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: 500, y: 30, size: 8, font, color: GREY }));
  return { bytes: await doc.save(), number: po.number };
}

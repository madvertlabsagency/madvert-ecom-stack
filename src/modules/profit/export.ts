/** Renders a ReportDoc as CSV, Excel or a printable PDF (real document layout, not a screenshot). */
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { exponent, formatMinor, minorToDecimal } from './money';
import type { ReportDoc } from './report-docs';

const cellText = (doc: ReportDoc, v: string | number | null, kind: string, symbol = false) =>
  v === null || v === '' ? '' : kind === 'money' && typeof v === 'number' ? (symbol ? formatMinor(v, doc.currency) : formatMinor(v, doc.currency, { symbol: false })) : String(v);

export function toCsv(doc: ReportDoc): string {
  const head = doc.columns.map((c) => c.label);
  const rows = doc.rows.map((r) => r.cells.map((v, i) => (doc.columns[i]!.kind === 'money' && typeof v === 'number' ? minorToDecimal(v, doc.currency) : v === null ? '' : `${'  '.repeat(i === 0 ? r.indent ?? 0 : 0)}${v}`)));
  const meta = [[doc.title], [doc.brand], [doc.periodLabel], [`Currency: ${doc.currency}`], [`Status: ${doc.status}`], [`Generated: ${doc.generatedAt}`], []];
  // Guard against spreadsheet formula injection from user-entered text.
  const safe = (x: unknown) => (typeof x === 'string' && /^[=+\-@]/.test(x) && !/^-?\d/.test(x) ? `'${x}` : x);
  return '﻿' + Papa.unparse([...meta, head, ...rows].map((r) => r.map(safe)));
}

export async function toXlsx(doc: ReportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Madvert Profit'; wb.created = new Date();
  const ws = wb.addWorksheet(doc.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  ws.addRow([doc.title]).font = { bold: true, size: 14 };
  ws.addRow([`${doc.brand} · ${doc.periodLabel} · ${doc.currency} · ${doc.status}`]);
  ws.addRow([`Generated ${doc.generatedAt} by Madvert Profit`]).font = { italic: true, color: { argb: 'FF64748B' } };
  ws.addRow([]);
  const h = ws.addRow(doc.columns.map((c) => c.label));
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A0F1C' } }; });
  const div = 10 ** exponent(doc.currency);
  const fmt = `#,##0${exponent(doc.currency) ? '.' + '0'.repeat(exponent(doc.currency)) : ''};[Red]-#,##0${exponent(doc.currency) ? '.' + '0'.repeat(exponent(doc.currency)) : ''}`;
  for (const r of doc.rows) {
    const row = ws.addRow(r.cells.map((v, i) => (doc.columns[i]!.kind === 'money' && typeof v === 'number' ? v / div : v)));
    doc.columns.forEach((c, i) => { if (c.kind === 'money') row.getCell(i + 1).numFmt = fmt; });
    if (r.indent) row.getCell(1).alignment = { indent: r.indent };
    if (r.style) row.font = { bold: true };
    if (r.style === 'total') row.eachCell((c) => { c.border = { top: { style: 'thin' }, bottom: { style: 'double' } }; });
  }
  ws.addRow([]);
  for (const n of doc.notes) ws.addRow([n]).font = { italic: true, color: { argb: 'FF64748B' } };
  ws.columns.forEach((col, i) => { col.width = i === 0 ? 46 : doc.columns[i]?.kind === 'text' ? 22 : 18; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
const NAVY = rgb(10 / 255, 15 / 255, 28 / 255), BLUE = rgb(0, 180 / 255, 1), GREY = rgb(100 / 255, 116 / 255, 139 / 255), LINE = rgb(226 / 255, 232 / 255, 240 / 255);
/** pdf-lib standard fonts use WinAnsi; replace anything they can't encode. */
const ansi = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E -ÿ–—•…]/g, '?');

function fit(text: string, font: PDFFont, size: number, width: number) {
  let t = ansi(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(t + '…', size) > width) t = t.slice(0, -1);
  return t + '…';
}

export async function toPdf(doc: ReportDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${doc.title} – ${doc.brand}`); pdf.setAuthor('Madvert Profit'); pdf.setCreator('Madvert Profit by Madvert Labs'); pdf.setProducer('Madvert Profit');
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const landscape = doc.columns.length > 4;
  const [W, H] = landscape ? [841.89, 595.28] : [595.28, 841.89];
  const M = 40, usable = W - 2 * M;
  // First column gets the room; money columns are fixed width.
  const fixed = doc.columns.slice(1).map((c) => (c.kind === 'money' ? 92 : c.kind === 'number' ? 50 : 80));
  const first = Math.max(120, usable - fixed.reduce((a, b) => a + b, 0));
  const widths = [first, ...fixed.map((w) => (first === 120 ? (w * (usable - 120)) / fixed.reduce((a, b) => a + b, 0) : w))];
  let page: PDFPage, y = 0;

  const header = (p: PDFPage, firstPage: boolean) => {
    p.drawRectangle({ x: 0, y: H - 56, width: W, height: 56, color: NAVY });
    p.drawText('MADVERT PROFIT', { x: M, y: H - 26, size: 9, font: bold, color: BLUE });
    p.drawText(ansi(doc.brand), { x: M, y: H - 43, size: 13, font: bold, color: rgb(1, 1, 1) });
    const right = ansi(`${doc.currency} · ${doc.periodLabel}`);
    p.drawText(right, { x: W - M - font.widthOfTextAtSize(right, 9), y: H - 36, size: 9, font, color: rgb(0.85, 0.9, 0.95) });
    let yy = H - 84;
    if (firstPage) {
      p.drawText(ansi(doc.title), { x: M, y: yy, size: 17, font: bold, color: NAVY }); yy -= 16;
      p.drawText(ansi(`${doc.periodLabel}  ·  Generated ${doc.generatedAt}`), { x: M, y: yy, size: 8.5, font, color: GREY }); yy -= 18;
      const st = ansi(`Status: ${doc.status}`), sw = bold.widthOfTextAtSize(st, 8.5) + 12;
      const warn = /provisional|out of|not/i.test(doc.status);
      p.drawRectangle({ x: M, y: yy - 4, width: sw, height: 15, color: warn ? rgb(1, 0.95, 0.84) : rgb(0.9, 0.97, 1) });
      p.drawText(st, { x: M + 6, y: yy, size: 8.5, font: bold, color: warn ? rgb(0.57, 0.25, 0.05) : NAVY }); yy -= 26;
      if (doc.summary.length) {
        const bw = (usable - (doc.summary.length - 1) * 8) / doc.summary.length;
        doc.summary.forEach((s, i) => {
          const x = M + i * (bw + 8);
          p.drawRectangle({ x, y: yy - 30, width: bw, height: 40, borderColor: LINE, borderWidth: 1 });
          p.drawText(fit(s.label, font, 8, bw - 12), { x: x + 6, y: yy - 2, size: 8, font, color: GREY });
          const v = s.kind === 'money' && typeof s.value === 'number' ? formatMinor(s.value, doc.currency) : String(s.value);
          p.drawText(fit(v, bold, 12, bw - 12), { x: x + 6, y: yy - 21, size: 12, font: bold, color: NAVY });
        });
        yy -= 50;
      }
    }
    // Column header
    p.drawRectangle({ x: M, y: yy - 5, width: usable, height: 18, color: rgb(0.96, 0.97, 0.98) });
    let x = M;
    doc.columns.forEach((c, i) => {
      const t = fit(c.label, bold, 8, widths[i]! - 6);
      const tx = c.kind === 'text' ? x + 4 : x + widths[i]! - 4 - bold.widthOfTextAtSize(t, 8);
      p.drawText(t, { x: tx, y: yy, size: 8, font: bold, color: GREY }); x += widths[i]!;
    });
    return yy - 18;
  };
  const newPage = (firstPage = false) => { page = pdf.addPage([W, H]); y = header(page, firstPage); };
  newPage(true);

  for (const r of doc.rows) {
    if (y < M + 30) newPage();
    const f = r.style ? bold : font, size = r.style === 'total' ? 9.5 : 8.8;
    if (r.style === 'total') page!.drawLine({ start: { x: M, y: y + 11 }, end: { x: M + usable, y: y + 11 }, thickness: 0.8, color: NAVY });
    let x = M;
    r.cells.forEach((v, i) => {
      const c = doc.columns[i]!;
      const ind = i === 0 ? (r.indent ?? 0) * 10 : 0;
      const t = fit(cellText(doc, v, c.kind), f, size, widths[i]! - 8 - ind);
      const neg = c.kind === 'money' && typeof v === 'number' && v < 0;
      const tx = c.kind === 'text' ? x + 4 + ind : x + widths[i]! - 4 - f.widthOfTextAtSize(t, size);
      page!.drawText(t, { x: tx, y, size, font: f, color: neg ? rgb(0.75, 0.1, 0.1) : NAVY });
      x += widths[i]!;
    });
    page!.drawLine({ start: { x: M, y: y - 4 }, end: { x: M + usable, y: y - 4 }, thickness: 0.4, color: LINE });
    y -= r.style === 'heading' ? 17 : 15;
  }
  if (doc.notes.length) {
    y -= 8;
    for (const n of ['Notes and assumptions', ...doc.notes]) {
      const words = ansi(n).split(' '); let line = '';
      const lines: string[] = [];
      for (const w of words) { if (font.widthOfTextAtSize(line + ' ' + w, 8) > usable) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w; }
      lines.push(line);
      for (const l of lines) { if (y < M + 20) newPage(); page!.drawText(l, { x: M, y, size: 8, font: n === 'Notes and assumptions' ? bold : font, color: GREY }); y -= 11; }
    }
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const t = `Page ${i + 1} of ${pages.length}`;
    p.drawText(t, { x: W - M - font.widthOfTextAtSize(t, 8), y: 22, size: 8, font, color: GREY });
    p.drawText(ansi(`${doc.title} · ${doc.brand} · Madvert Profit by Madvert Labs`), { x: M, y: 22, size: 8, font, color: GREY });
  });
  return pdf.save();
}

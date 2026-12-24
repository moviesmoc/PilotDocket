import PDFDocument from 'pdfkit';
import path from 'node:path';
import fs from 'node:fs';
import { rootDir, PRODUCT } from '../config.js';

const fontRegular = path.join(rootDir, 'node_modules/@expo-google-fonts/ibm-plex-sans/IBMPlexSans_400Regular.ttf');
const fontBold = path.join(rootDir, 'node_modules/@expo-google-fonts/ibm-plex-sans/IBMPlexSans_600SemiBold.ttf');

export interface PdfTable {
  headers: string[];
  rows: (string | number | null | undefined)[][];
  widths?: number[];
}

export interface PdfSection {
  heading: string;
  paragraphs?: string[];
  table?: PdfTable;
  bullets?: string[];
}

export interface PdfDocInput {
  title: string;
  subtitle?: string;
  meta?: string[];
  sections: PdfSection[];
  footerNote?: string;
}

const INK = '#152E35';
const TEAL = '#006357';
const MUTED = '#465F64';
const RULE = '#CFDBD6';

export function buildPdf(input: PdfDocInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      if (!fs.existsSync(fontRegular)) throw new Error('PDF font is missing from the local bundle');
      const doc = new PDFDocument({ size: 'A4', margins: { top: 52, bottom: 60, left: 48, right: 48 }, bufferPages: true, info: { Title: `${input.title} · ${PRODUCT.name}`, Author: PRODUCT.name } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.registerFont('body', fontRegular);
      doc.registerFont('bold', fontBold);
      if (fs.existsSync(fontBold)) doc.registerFont('strong', fontBold);
      else doc.registerFont('strong', fontRegular);

      const contentWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const bottomLimit = () => doc.page.height - doc.page.margins.bottom;

      const ensure = (needed: number) => {
        if (doc.y + needed > bottomLimit()) doc.addPage();
      };
      const drawTableHeader = (table: PdfTable, widths: number[]) => {
        const rowH = 20;
        ensure(rowH + 20);
        const y = doc.y;
        doc.save().rect(doc.page.margins.left, y, contentWidth, rowH).fill(INK).restore();
        doc.font('bold').fontSize(8).fillColor('#FFFFFF');
        let x = doc.page.margins.left + 4;
        table.headers.forEach((h, i) => {
          doc.text(String(h), x, y + 6, { width: widths[i]! - 8, lineBreak: false });
          x += widths[i]!;
        });
        doc.y = y + rowH;
        doc.fillColor(INK);
      };

      // Header band
      doc.font('bold').fontSize(9).fillColor(TEAL).text(PRODUCT.name.toUpperCase(), { characterSpacing: 1.2 });
      doc.moveDown(0.3);
      doc.font('strong').fontSize(20).fillColor(INK).text(input.title);
      if (input.subtitle) {
        doc.moveDown(0.2);
        doc.font('body').fontSize(10.5).fillColor(MUTED).text(input.subtitle);
      }
      if (input.meta?.length) {
        doc.moveDown(0.4);
        doc.font('body').fontSize(8.5).fillColor(MUTED);
        for (const line of input.meta) doc.text(line);
      }
      doc.moveDown(0.6);
      doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.margins.left + contentWidth, doc.y).lineWidth(0.8).strokeColor(RULE).stroke();
      doc.moveDown(0.7);

      for (const section of input.sections) {
        ensure(40);
        doc.font('strong').fontSize(12.5).fillColor(TEAL).text(section.heading);
        doc.moveDown(0.25);
        if (section.paragraphs?.length) {
          doc.font('body').fontSize(9.5).fillColor(INK);
          for (const p of section.paragraphs) {
            if (!p) continue;
            ensure(24);
            doc.text(p, { width: contentWidth, align: 'left' });
            doc.moveDown(0.3);
          }
        }
        if (section.bullets?.length) {
          doc.font('body').fontSize(9.5).fillColor(INK);
          for (const b of section.bullets) {
            ensure(20);
            doc.text(`•  ${b}`, { width: contentWidth - 6, indent: 6 });
            doc.moveDown(0.15);
          }
        }
        if (section.table) {
          const table = section.table;
          const n = table.headers.length;
          const widths = table.widths ?? Array(n).fill(contentWidth / n);
          drawTableHeader(table, widths);
          let zebra = false;
          for (const row of table.rows) {
            const cells = row.map((v) => (v === null || v === undefined ? '' : String(v)));
            doc.font('body').fontSize(8.2);
            const heights = cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i]! - 8 }));
            const rowH = Math.max(16, Math.min(...heights.concat([70])) + 8);
            if (doc.y + rowH > bottomLimit()) {
              doc.addPage();
              drawTableHeader(table, widths);
              zebra = false;
            }
            const y = doc.y;
            if (zebra) doc.save().rect(doc.page.margins.left, y, contentWidth, rowH).fill('#F1F5F3').restore();
            let x = doc.page.margins.left + 4;
            doc.font('body').fontSize(8.2).fillColor(INK);
            cells.forEach((c, i) => {
              doc.text(c, x, y + 4, { width: widths[i]! - 8, height: rowH - 4, ellipsis: true });
              x += widths[i]!;
            });
            doc.moveTo(doc.page.margins.left, y + rowH).lineTo(doc.page.margins.left + contentWidth, y + rowH).lineWidth(0.4).strokeColor(RULE).stroke();
            doc.y = y + rowH;
            zebra = !zebra;
          }
          doc.moveDown(0.6);
        }
        doc.moveDown(0.4);
      }

      // Footer with page numbers on every page.
      const range = doc.bufferedPageRange();
      const total = range.count;
      for (let i = range.start; i < range.start + total; i++) {
        doc.switchToPage(i);
        const y = doc.page.height - 40;
        doc.moveTo(doc.page.margins.left, y - 8).lineTo(doc.page.margins.left + contentWidth, y - 8).lineWidth(0.5).strokeColor(RULE).stroke();
        doc.font('body').fontSize(7.5).fillColor(MUTED);
        doc.text(`${PRODUCT.name} · ${PRODUCT.demoNotice} · ${input.footerNote ?? 'Prototype record. Not a government document, legal signature or purchase order.'}`, doc.page.margins.left, y, { width: contentWidth - 90, lineBreak: false });
        doc.text(`Page ${i - range.start + 1} of ${total}`, doc.page.margins.left + contentWidth - 85, y, { width: 85, align: 'right', lineBreak: false });
      }
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula execution.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

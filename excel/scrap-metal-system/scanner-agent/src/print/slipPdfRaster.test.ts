import { describe, it, expect } from 'vitest';
import { PDFDocument, PageSizes, rgb } from 'pdf-lib';
import { parseJpegInfo } from '../image/jpegInfo';
import { rasterSlipPdf } from './slipPdfRaster';

describe('same snapshot PDF to actual-size slip images', () => {
  it('renders every A4 page at 300dpi with one consistent JFIF density', async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 2; i++) doc.addPage(PageSizes.A4).drawRectangle({ x: 50, y: 100, width: 100, height: 100, color: rgb(i, 0, 0) });
    const pages = await rasterSlipPdf(Buffer.from(await doc.save()));
    expect(pages).toHaveLength(2);
    for (const p of pages) {
      expect(parseJpegInfo(p)).toMatchObject({ width: 2480, height: 3508 });
      expect(p[13]).toBe(1); // dpi rather than dpcm
      expect(p.readUInt16BE(14)).toBe(300);
      expect(p.readUInt16BE(16)).toBe(300);
    }
    expect(pages[0]).not.toEqual(pages[1]);
  });
  it('rejects non-A4 instead of fitting it', async () => {
    const doc = await PDFDocument.create(); doc.addPage(PageSizes.Letter);
    await expect(rasterSlipPdf(Buffer.from(await doc.save()))).rejects.toThrow('portrait A4');
  });
  it('rejects malformed and oversized payloads before parsing', async () => {
    await expect(rasterSlipPdf(Buffer.from('not pdf'))).rejects.toThrow('invalid');
    await expect(rasterSlipPdf(Buffer.alloc(21 * 1024 * 1024))).rejects.toThrow('oversized');
  });
});

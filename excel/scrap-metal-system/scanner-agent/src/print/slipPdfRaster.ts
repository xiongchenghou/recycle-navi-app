import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';

export const SLIP_DPI = 300;
export const MAX_SLIP_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_SLIP_PAGES = 32;

/** JFIF density is the physical-size contract; pixel count alone is not 100%. */
export function jpegWithDensity(jpeg: Buffer, dpi = SLIP_DPI): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('invalid JPEG');
  const density = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 1, 0, 0, 0, 0, 0, 0]);
  density.writeUInt16BE(dpi, 12);
  density.writeUInt16BE(dpi, 14);
  // Remove an existing JFIF header instead of leaving contradictory densities.
  const oldJfif = jpeg[2] === 0xff && jpeg[3] === 0xe0 && jpeg.subarray(6, 11).toString('ascii') === 'JFIF\0';
  const rest = oldJfif ? 4 + jpeg.readUInt16BE(4) : 2;
  return Buffer.concat([jpeg.subarray(0, 2), density, jpeg.subarray(rest)]);
}

/** Rasterize the existing snapshot, never compose a second slip PDF. All pages before sending. */
export async function rasterSlipPdf(pdf: Buffer): Promise<Buffer[]> {
  if (pdf.length > MAX_SLIP_PDF_BYTES || pdf.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error('invalid or oversized slip PDF');
  }
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const task = getDocument({
    data: new Uint8Array(pdf),
    // PDF.js requires a literal URL slash; Windows fs also accepts this separator.
    cMapUrl: path.join(root, 'cmaps') + '/',
    cMapPacked: true,
    standardFontDataUrl: path.join(root, 'standard_fonts') + '/',
    wasmUrl: path.join(root, 'wasm') + '/',
    useSystemFonts: false,
    // 字形の警告（"Not enough space in charstrings…"）を console へ書かせない。描画には無害で、
    // 出力先の無い代理では書くこと自体が落ちる原因になった（2026-10-15・guardStdio 参照）。0 = ERRORS のみ。
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages < 1 || doc.numPages > MAX_SLIP_PAGES) throw new Error('slip page limit');
    const pages: Buffer[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const original = page.getViewport({ scale: 1 });
      if (Math.abs(original.width - 595.276) > 1 || Math.abs(original.height - 841.89) > 1) {
        throw new Error('slip PDF must be portrait A4; scaling is prohibited');
      }
      const viewport = page.getViewport({ scale: SLIP_DPI / 72 });
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
      const context = canvas.getContext('2d');
      await page.render({
        canvas: canvas as unknown as Parameters<typeof page.render>[0]['canvas'],
        canvasContext: context as unknown as Parameters<typeof page.render>[0]['canvasContext'],
        viewport,
        background: '#ffffff',
        intent: 'print',
      }).promise;
      pages.push(jpegWithDensity(await canvas.encode('jpeg', 95)));
      page.cleanup();
      canvas.width = 1;
      canvas.height = 1;
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

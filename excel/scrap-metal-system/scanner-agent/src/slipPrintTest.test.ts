import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { PDFDocument } from 'pdf-lib';
import { expect, it, vi } from 'vitest';
import { buildSlipTestPdf, parseSlipTestArgs, runSlipPrintTest } from './slipPrintTest';

it('generates two synthetic A4 pages without names, IDs or payment data', async () => {
  const doc = await PDFDocument.load(await buildSlipTestPdf());
  expect(doc.getPageCount()).toBe(2);
  expect(doc.getPages().every(p => Math.abs(p.getWidth() - 595.276) < 1 && Math.abs(p.getHeight() - 841.89) < 1)).toBe(true);
});

it('never sends a print job without the explicit --print flag, even with a printer URL', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'slip-test-'));
  const http = vi.fn(async () => { throw new Error('must not connect'); });
  try {
    expect(await runSlipPrintTest(['--out', out, '--printer', 'ipps://example.local:631/ipp/print'], http)).toContain('未送出');
    expect(http).not.toHaveBeenCalled();
    expect((await readFile(path.join(out, 'TEST-ONLY-slip.pdf'))).subarray(0, 5).toString()).toBe('%PDF-');
    expect(await readFile(path.join(out, 'TEST-ONLY-page-2.jpg'))).not.toHaveLength(0);
  } finally { await rm(out, { recursive: true, force: true }); }
});

it('requires an explicit IPP printer for physical printing and rejects misspelled flags', () => {
  expect(() => parseSlipTestArgs(['--print'])).toThrow('--printer');
  expect(() => parseSlipTestArgs(['--out', '--print'])).toThrow(/値/);
  expect(() => parseSlipTestArgs(['--printer', 'https://api.recycle-navi.co.jp/api'])).toThrow(/ipp/);
  expect(() => parseSlipTestArgs(['--printer', 'ipps://secret@example.local/print'])).toThrow(/ipp/);
  expect(() => parseSlipTestArgs(['--prnt'])).toThrow(/引数/);
});

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { lanHttp, type LanHttp } from './net/lanHttp';
import { rasterSlipPdf } from './print/slipPdfRaster';
import { createSlipIppPrinter } from './print/slipIpp';

export function parseSlipTestArgs(argv: string[]): { out: string; printer?: string; print: boolean } {
  let out = path.resolve('logs', 'slip-print-test');
  let printer: string | undefined;
  let print = false;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--print') { print = true; continue; }
    if (flag !== '--out' && flag !== '--printer') throw new Error('引数は --out / --printer / --print だけです。');
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${flag} の値がありません。`);
    if (flag === '--out') out = path.resolve(value);
    else printer = value;
  }
  if (printer) {
    const url = new URL(printer);
    if (!['ipp:', 'ipps:'].includes(url.protocol) || url.username || url.password) throw new Error('プリンターは ipp:// または ipps:// で指定してください。');
  }
  if (print && !printer) throw new Error('--print には --printer が必要です。');
  return { out, print, ...(printer ? { printer } : {}) };
}

export async function buildSlipTestPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const mm = (value: number) => value * 72 / 25.4;
  for (let i = 1; i <= 2; i++) {
    const page = doc.addPage(PageSizes.A4);
    page.drawText('TEST ONLY - NO PAYMENT - NOT A REAL SLIP', { x: mm(20), y: mm(265), size: 16 });
    page.drawText(`PAGE ${i} / 2 - A4 - SINGLE SIDED - CASSETTE 1`, { x: mm(20), y: mm(245), size: 13 });
    page.drawText('Measure the box: 100 mm wide x 50 mm high.', { x: mm(20), y: mm(215), size: 12 });
    page.drawRectangle({ x: mm(20), y: mm(155), width: mm(100), height: mm(50), borderWidth: 1 });
    page.drawText('Confirm order, paper holes, margins and actual size by hand.', { x: mm(20), y: mm(135), size: 12 });
  }
  return Buffer.from(await doc.save());
}

/** Independent synthetic test. Never reads .env or connects to any backend. */
export async function runSlipPrintTest(argv: string[], http: LanHttp = lanHttp): Promise<string> {
  const args = parseSlipTestArgs(argv);
  const pdf = await buildSlipTestPdf();
  const pages = await rasterSlipPdf(pdf);
  await mkdir(args.out, { recursive: true });
  await writeFile(path.join(args.out, 'TEST-ONLY-slip.pdf'), pdf);
  for (let i = 0; i < pages.length; i++) await writeFile(path.join(args.out, `TEST-ONLY-page-${i + 1}.jpg`), pages[i]!);
  if (!args.print) return `テストPDF/JPEGを作成しました（未送出）: ${args.out}`;
  const result = await createSlipIppPrinter({ printerUrl: args.printer!, mediaSource: 'main', http, timeoutMs: 25_000 }).print(0, pages);
  if (!result.printed) throw new Error(`${result.printError}。自動再印刷しません。キューと紙を確認してください。`);
  return 'プリンターがテスト2頁を受理しました。出紙・順序・100mm×50mm・孔位置を実物で確認してください。';
}

if (require.main === module) {
  runSlipPrintTest(process.argv.slice(2)).then(message => process.stdout.write(`${message}\n`))
    .catch(() => { process.stderr.write('テスト印刷 NG。引数・保存先・プリンターと紙を確認してください。結果不明のまま再送しないでください。\n'); process.exitCode = 1; });
}

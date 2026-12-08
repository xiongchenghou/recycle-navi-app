import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { withAutoSave, type SaveState } from './autoSave';

/**
 * 大王 11-18 裁定「开单后自动存」: 台帳に書いたら（有網・断網・続き伝票・印刷確認の時刻も）すぐ工作簿を保存。
 * 11-18 真断网测试: 断網の 3 枚を台帳に書いたあと保存せずに閉じられ、補発するものが無くなった。
 */
function fixture(save: () => Promise<boolean>) {
  const inner = new MemoryBook();
  let calls = 0;
  inner.saveFile = async () => { calls++; return save(); };
  const states: SaveState[] = [];
  const book = withAutoSave(inner, (s) => states.push(s));
  return { inner, book, states, calls: () => calls };
}
const row = { 伝票番号: '仮-TEST01-001', clientId: 'c1', 品名: '雑線' };

describe('台帳に書いたらすぐ保存', () => {
  it('行を足したら保存する', async () => {
    const f = fixture(async () => true);
    await f.book.appendRows([row]);
    expect(f.calls()).toBe(1);
    expect(f.states).toEqual(['saved']);
  });
  it('行を直したら（補発の結果・印刷時刻・記入時刻）保存する', async () => {
    const f = fixture(async () => true);
    await f.book.appendRows([row]);
    await f.book.applyChanges([{ idx: 0, set: { 印刷時刻: '2026-11-18 03:00' } }]);
    expect(f.calls()).toBe(2);
  });
  it('Web の直しで伝票の行を差し替えたら保存する・拉回の游標は中身へ素通し', async () => {
    const f = fixture(async () => true);
    await f.book.appendRows([row]);
    await f.book.replaceSlipRows([0], [{ ...row, 品名: '銅' }]);
    expect(f.calls()).toBe(2);
    expect((await f.inner.readLedger())[0].品名).toBe('銅');
    await f.book.writePull({ cursor: 'c9', okAt: '11:42' });
    expect(await f.inner.readPull()).toEqual({ cursor: 'c9', okAt: '11:42' });
  });
  it('保存できない（一度も保存していない Book1・取消）: 止めずに台帳は書いたまま・画面に「未保存」', async () => {
    const f = fixture(async () => false);
    await f.book.appendRows([row]);
    expect((await f.inner.readLedger()).length).toBe(1);
    expect(f.states).toEqual(['unsaved']);
  });
  it('保存で例外: 投げない（開単・印刷を挡めない）・画面に「未保存」', async () => {
    const f = fixture(async () => { throw new Error('save failed'); });
    await expect(f.book.appendRows([row])).resolves.toBeUndefined();
    expect((await f.inner.readLedger()).length).toBe(1);
    expect(f.states).toEqual(['unsaved']);
  });
  it('読むだけでは保存しない', async () => {
    const f = fixture(async () => true);
    await f.book.readLedger();
    expect(f.calls()).toBe(0);
  });
});

it('Excel の中では本物の台帳をこの包みで開く・未保存は赤い帯', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  expect(main).toMatch(/withAutoSave\(new ExcelBook\(\)/);
  const html = readFileSync(resolve(__dirname, '../taskpane.html'), 'utf8');
  expect(html).toMatch(/id="save-bar"[^>]*hidden/);
  expect(html).toMatch(/ファイルが未保存です。今すぐ保存してください/);
  const xb = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  expect(xb).toMatch(/workbook\.save\(/);
  // 印刷確認・ログインの画面でも見える（開単画面の中に置くと印刷確認で消えた・11-18 実機）
  expect(html.indexOf('id="save-bar"')).toBeLessThan(html.indexOf('<section'));
  // 保存先の無いブック・一度失敗したファイルでは save を呼ばない（Mac でフォルダ許可の窓が開単のたびに出た）
  expect(xb).toMatch(/Office\.context\.document\?\.url/);
  expect(xb).toMatch(/this\.saveFailedAt === url\) return false/);
});

describe('包む側が Book の手続きを落とさない（#1690 後: clearWebFill が包みで消え、紫の底が日が替わっても残っていた）', () => {
  it('中の工作簿にある手続きは全部、包んだ側からも呼べる', async () => {
    const inner = new MemoryBook() as MemoryBook & Record<string, unknown>;
    const called: string[] = [];
    inner.clearWebFill = async () => { called.push('clearWebFill'); };
    inner.onLedgerChanged = () => { called.push('onLedgerChanged'); };
    const book = withAutoSave(inner, () => undefined);
    await book.clearWebFill?.();
    book.onLedgerChanged?.(() => undefined);
    expect(called).toEqual(['clearWebFill', 'onLedgerChanged']);
  });
  it('Book の手続きの名前はどれも包みに書いてある', () => {
    const iface = readFileSync(resolve(__dirname, 'book.ts'), 'utf8');
    const body = iface.slice(iface.indexOf('export interface Book {'), iface.indexOf('\n}', iface.indexOf('export interface Book {')));
    const names = [...body.matchAll(/^ {2}([a-zA-Z]+)\??\(/gm)].map((m) => m[1]);
    const wrap = readFileSync(resolve(__dirname, 'autoSave.ts'), 'utf8');
    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((n) => !new RegExp(`\\b${n}:`).test(wrap))).toEqual([]);
  });
});

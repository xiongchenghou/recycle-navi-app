/**
 * A の観察（統括窗 11-24 で bug と判断）: 多行の伝票で 2 行目から下だけ 車号・顧客・備考を直す → 黄字 →「直す」で送ると
 * 表の頭（車号など）は 1 行目しか読まない（ledger.ts buildSlip）→ 直した値は送られないのに黄字が消え、また黙って食い違う。
 * → 同じ伝票で行ごとに頭の欄が違えば「直す」で送らない・黄字は残し「どの行も同じにしてください」と言う。揃えたら今のとおり。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { driftFixChanges, driftSlips, headMismatch, mixedText } from './drift';
import { SYNCED, type Row } from './ledger';
import { webSlipRows, type WebSlip } from './webPull';

const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00', customerId: 12, customerName: '架空工業',
  plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 192000, region: '品川', operatorName: '山田', remarks: '',
  items: [
    { productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
    { productId: 4, productName: '銅', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
  ], ...o,
});
const two = (): Row[] => webSlipRows(web(), '').map((r) => ({ ...r, 金額: 96000, 伝票合計: 192000 }));

describe('同じ伝票で頭の欄が行ごとに違う', () => {
  it('2 行目だけ 車号・顧客・備考・支払・区分・日付・税率を直すと、その欄の名前を返す', () => {
    const cases: Array<[string, unknown, string]> = [['車号', '5678', '車号'], ['顧客入力', '別の会社', 'お客様'], ['備考', '後で', '備考'],
      ['支払', '振込', '支払'], ['区分', '販売', '区分'], ['日付', '2026-11-18', '日付'], ['税率', 8, '税率']];
    for (const [k, v, label] of cases) {
      const rows = two();
      rows[1] = { ...rows[1], [k]: v };
      expect(headMismatch(rows, ['39271']).get('39271'), k).toEqual([label]);
    }
  });
  it('どの行も同じなら空・下の行が空（1 行目を使う。手書きは 1 行目だけ書く）も違いとしない', () => {
    expect(headMismatch(two(), ['39271']).size).toBe(0);
    const rows = two();
    rows[1] = { ...rows[1], 車号: '', 備考: '', 顧客入力: '' };
    expect(headMismatch(rows, ['39271']).size).toBe(0);
  });
  it('読み返しの形（車号の数字・日付の通し番号と字・前後の空白）では違いとしない', () => {
    const rows = two();
    rows[0] = { ...rows[0], 車号: 1234, 日付: 46343 };
    rows[1] = { ...rows[1], 車号: ' 1234 ', 日付: '2026-11-17' };
    expect(headMismatch(rows, ['39271']).size).toBe(0);
  });
  it('聞いた伝票だけ見る（別の伝票は混ぜない）', () => {
    const other = webSlipRows(web({ slipNo: 39272 }), '');
    other[1] = { ...other[1], 車号: '9999' }; // 別の伝票は揃っていない
    const rows = [...two(), ...other];
    expect(headMismatch(rows, ['39271']).size).toBe(0);
    expect([...headMismatch(rows, ['39271', '39272']).keys()]).toEqual(['39272']);
  });
});

describe('「直す」は揃っていない伝票を送らない・黄字は残る', () => {
  it('2 行目だけ車号を直した → 黄字の対象・「直す」は何も変えない（未同期にしない）', () => {
    const rows = two();
    rows[1] = { ...rows[1], 車号: '5678' };
    expect(driftSlips(rows)).toEqual(['39271']);
    expect(driftFixChanges(rows, ['39271'])).toEqual([]);
  });
  it('揃った伝票と揃っていない伝票が両方あれば、揃った方だけ送る', () => {
    const a = two();
    a[1] = { ...a[1], 車号: '5678' };
    const b = webSlipRows(web({ slipNo: 39272 }), '').map((r) => ({ ...r, 車号: '5678' }));
    const ch = driftFixChanges([...a, ...b], ['39271', '39272']);
    expect(ch.map((c) => c.idx)).toEqual([2, 3]);
  });
  it('どの行も直したら今のとおり送る（未同期に）', async () => {
    const book = new MemoryBook();
    await book.appendRows(two().map((r) => ({ ...r, 車号: '5678' })));
    expect(driftFixChanges(await book.readLedger(), ['39271']).map((c) => c.idx)).toEqual([0, 1]);
    expect(book.rows.every((r) => r.状態 === SYNCED)).toBe(true);
  });
  it('面板の言い方', () => {
    expect(mixedText(new Map([['39271', ['車号']], ['39272', ['お客様', '備考']]])))
      .toBe('同じ伝票で車号・お客様・備考が行ごとに違います。どの行も同じにしてください（No.39271・39272）');
    expect(mixedText(new Map())).toBe('');
  });
});

describe('面板につなぐ', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  it('揃っていない伝票は「直す」の対象から外して言う・送れる伝票が無ければ「直す」を出さない', () => {
    expect(main).toContain('const mixed = headMismatch(rows, drift);');
    expect(main).toContain('const fixable = drift.filter((no) => !mixed.has(no));');
    expect(main).toContain("$('lc-drift-fix').hidden = !fixable.length;");
    expect(main).toMatch(/\$\('lc-drift-t'\)\.textContent = \[fixable\.length \? `\$\{DRIFT_TEXT\}（No\.\$\{fixable\.join\('・'\)\}）` : '', mixedText\(mixed\), noticeText\(notice\)\]\.filter\(Boolean\)\.join\('\\n'\);/);
  });
});

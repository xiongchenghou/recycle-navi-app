/**
 * 大王 11-24（A の問答卡「先上，车号客户另补」）: 送った後に Excel で 車号・顧客・備考 など金額の変わらない欄を直しても
 * 黙って系統と食い違っていた（#1842 の drift は金額しか見ていない）。
 * → 台帳に隠し列「送った中身」（送った時・拉回した時の人が書く欄の指紋）を持ち、今の中身と違えば同じ黄字＋「直す」。
 * 前の簿: 列は addMissingColumns が足し、隠すのは _端末 B15 の印で 1 回だけ。指紋の無い同期済の行は「一致」とみなす（見回りでは台帳に書かない）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { driftFixChanges, driftSlips } from './drift';
import { LEDGER_COLUMNS } from './formulas';
import { PENDING, SYNCED, type Row } from './ledger';
import { sentSig } from './sentSnapshot';
import { resync } from './sync';
import { planPull, webSlipRows, type WebSlip } from './webPull';

const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00', customerId: 12, customerName: '架空工業',
  plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 96000, region: '品川', operatorName: '山田', remarks: '',
  items: [{ productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 }], ...o,
});
const synced = (o: Partial<Record<string, unknown>> = {}): Row => {
  const r = webSlipRows(web(), '')[0];
  return { ...r, 金額: 96000, 伝票合計: 96000, ...o } as Row;
};

describe('指紋（人が書く欄）', () => {
  it('車号・顧客・備考・区分・支払・品名・重さ・単価のどれが変わっても変わる', () => {
    const a = sentSig(synced());
    for (const [k, v] of Object.entries({ 車号: '5678', 顧客入力: '別の会社', 備考: '後で皮重', 区分: '販売', 支払: '振込', 品名: '銅', 総重量: 1300, 皮重: 0, ダスト率入力: 5, 重量引: 3, 単価入力: 330 })) {
      expect(sentSig(synced({ [k]: v })), k).not.toBe(a);
    }
  });
  it('Excel が読み返す形の違い（数字の字・前後の空白・空と 0）では変わらない', () => {
    const a = sentSig(synced());
    expect(sentSig(synced({ 車号: 1234 }))).toBe(a);
    expect(sentSig(synced({ 総重量: '1280', 顧客入力: ' 架空工業 ' }))).toBe(a);
    expect(sentSig(synced({ 重量引: '' }))).toBe(a);
    expect(sentSig(synced({ 皮重: '980.0', 単価入力: '320.00' }))).toBe(a); // 系統の小数の字（BigDecimal）と Excel の数
  });
  it('式・系統の欄（金額・系統金額・状態・最後の変更）は入れない', () => {
    expect(sentSig(synced({ 金額: 1, 系統金額: 2, 状態: PENDING, 最後の変更: 'x', version: 9 }))).toBe(sentSig(synced()));
  });
});

describe('台帳の列', () => {
  it('「送った中身」は最後の列（前の簿へ足しても位置がずれない）', () => {
    expect(LEDGER_COLUMNS[LEDGER_COLUMNS.length - 1]).toBe('送った中身');
  });
});

describe('送った時・拉回した時に指紋を書く', () => {
  it('系統から来た行（新規・中身の入れ替え）は自分の指紋を持つ', () => {
    const r = webSlipRows(web(), '')[0];
    expect(r.送った中身).toBe(sentSig(r));
  });
  it('版だけ上がった（印刷・記入）拉回も指紋を書く（前の簿の指紋の無い行がここで埋まる）', () => {
    const before = [synced({ 送った中身: '' })];
    const p = planPull(before, [web({ version: 5, status: 'PRINTED' })], '11:40', () => 'Web');
    expect(p.set[0].set.送った中身).toBe(sentSig(before[0]));
  });
});

describe('食い違いを見つける（金額が同じでも）', () => {
  it('同期済で 指紋 ≠ 今の中身 → 黄字の対象', () => {
    const r = synced();
    expect(driftSlips([r])).toEqual([]);
    expect(driftSlips([{ ...r, 車号: '5678' }])).toEqual(['39271']);
    expect(driftSlips([{ ...r, 備考: '後で直す' }])).toEqual(['39271']);
  });
  it('前の簿の指紋の無い同期済の行は「一致」とみなす（誤って黄字にしない）', () => {
    expect(driftSlips([synced({ 送った中身: '', 車号: '5678' })])).toEqual([]);
  });
  it('送った時から金額が違っていた（印のある）伝票でも、後で車号を直せば黄字', () => {
    const r = synced({ 金額: 95999, 最後エラー: '系統と金額が違います（台帳は直していません）: 1 行目' });
    expect(driftSlips([r])).toEqual([]);
    expect(driftSlips([{ ...r, 車号: '5678' }])).toEqual(['39271']);
  });
});

describe('「直す」で車号の直しを送る', () => {
  it('PUT に直した車号が乗る・送れたら指紋が新しい中身になり黄字が消える', async () => {
    const book = new MemoryBook();
    await book.appendRows([synced()]);
    Object.assign(book.rows[0], { 車号: '5678' });
    expect(driftSlips(await book.readLedger())).toEqual(['39271']);
    await book.applyChanges(driftFixChanges(await book.readLedger(), ['39271']));
    const sent: any[] = [];
    const api = {
      createSlip: async () => { throw new Error('作らない'); },
      lookup: async () => ({ slips: [web()], missing: [] }),
      updateSlip: async (no: number, base: number, slip: any) => {
        sent.push({ no, base, plate: slip.plateNo });
        const s = web({ version: 5, plateNo: '5678' });
        return { ...s, slips: [s], voided: [] };
      },
    };
    await resync(book, api as any, () => 'x');
    expect(sent).toEqual([{ no: 39271, base: 4, plate: '5678' }]);
    expect(book.rows[0]).toMatchObject({ 状態: SYNCED, version: 5 });
    expect(book.rows[0].送った中身).toBe(sentSig(book.rows[0]));
    expect(driftSlips(await book.readLedger())).toEqual([]);
  });
});

describe('前の簿の移行（Excel）', () => {
  const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  it('隠すのは _端末 B15 の印で 1 回だけ（人が出して見ても次に開いたとき隠し直さない）', () => {
    expect(src).toMatch(/const SENT_COL_VER = '[^']+';/);
    expect(src).toMatch(/async function hideSentColumn\(ctx: Excel\.RequestContext, t: Excel\.Table\) \{[\s\S]*?getRange\('A15:B15'\)[\s\S]*?=== SENT_COL_VER\) return;[\s\S]*?t\.columns\.getItem\('送った中身'\)\.getRange\(\)\.columnHidden = true;[\s\S]*?mark\.values = \[\['送った中身を隠した', SENT_COL_VER\]\];/);
    expect(src).toContain("await hideSentColumn(ctx, ctx.workbook.tables.getItem(T_LEDGER));");
  });
});

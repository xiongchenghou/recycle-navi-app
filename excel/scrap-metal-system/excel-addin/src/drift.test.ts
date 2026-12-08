/**
 * A 差し戻し②: 手書きの伝票が 30 秒で送られた後（例: 皮重待ちで 30 秒たち皮重 0 で系統に入った）、
 * Excel のその行がまた直される（皮重を書き足す）と、台帳の金額と系統の金額が黙って食い違っていた。
 * → 面板に黄色で「Excel と系統が違います。『直す』で送ってください」・「直す」で直した中身を送る（直しの PUT）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { DRIFT_TEXT, driftFixChanges, driftSlips } from './drift';
import { PENDING, SYNCED, type Row } from './ledger';
import { resync } from './sync';
import { webSlipRows, type WebSlip } from './webPull';

const row = (o: Partial<Record<string, unknown>>): Row =>
  ({ 伝票番号: 39271, clientId: 'c1', version: 4, 状態: SYNCED, 品名: '雑線', 金額: 96000, 系統金額: 96000, 伝票合計: 96000, 系統合計: 96000, 最後エラー: '', ...o } as unknown as Row);

describe('送った後に Excel で直された伝票を見つける', () => {
  it('同期済で 台帳の金額 ≠ 系統金額（または合計）の伝票だけ', () => {
    const rows = [
      row({}),
      row({ 伝票番号: 39272, 金額: 90000 }),
      row({ 伝票番号: 39273, 伝票合計: 1 }),
      row({ 伝票番号: 39274, 状態: PENDING, 金額: 1 }), // 送る途中（未同期）は補発が受ける
      row({ 伝票番号: 39275, 金額: '' }), // 式がまだ出ていない
      row({ 伝票番号: 39276, version: '', 金額: 1 }), // 版が無い＝直しを送れない（古い行）
    ];
    expect(driftSlips(rows)).toEqual(['39272', '39273']);
  });
  it('送った時から違っていた（「台帳は直していません」の印がある）伝票は言わない＝「直す」が回り続けない', () => {
    const rows = [row({ 金額: 95999, 最後エラー: '系統と金額が違います（台帳は直していません）: 1 行目 台帳 ¥95999 → 系統 ¥96000' })];
    expect(driftSlips(rows)).toEqual([]);
  });
  it('「直す」が変えるのは選んだ伝票の同期済の行だけ（作廃・要選択の行、別の伝票は触らない）', () => {
    const rows = [row({ 金額: 1 }), row({ 状態: '作廃' }), row({ 状態: '要選択' }), row({ 伝票番号: 39272, 金額: 1 })];
    expect(driftFixChanges(rows, ['39271']).map((c) => c.idx)).toEqual([0]);
  });
  it('面板の言い方', () => {
    expect(DRIFT_TEXT).toBe('Excel と系統が違います。『直す』で送ってください');
  });
});

const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00', customerId: 12, customerName: '架空工業',
  plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 96000, region: '品川', operatorName: '山田',
  items: [{ productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 409600 }], ...o,
});

describe('「直す」で直した中身を送る', () => {
  it('その伝票の行を未同期（版は残す）にして補発 → 直しの PUT（作り直さない）・送れたら同期済で食い違いが消える', async () => {
    const book = new MemoryBook();
    await book.appendRows(webSlipRows(web(), ''));
    // 皮重 0 で系統に入った後、Excel で皮重を書き足した（台帳の式が金額を出し直す）
    Object.assign(book.rows[0], { 皮重: 980, 金額: 96000, 伝票合計: 96000, 系統金額: 409600, 系統合計: 409600 });
    expect(driftSlips(await book.readLedger())).toEqual(['39271']);

    const ch = driftFixChanges(await book.readLedger(), ['39271']);
    expect(ch).toEqual([{ idx: 0, set: { 状態: PENDING, 最後エラー: '' } }]);
    await book.applyChanges(ch);

    const sent: any[] = [];
    const api = {
      createSlip: async () => { throw new Error('作らない'); },
      lookup: async () => ({ slips: [web()], missing: [] }),
      updateSlip: async (no: number, base: number, slip: any) => {
        sent.push({ no, base, tare: slip.items[0].emptyWeight });
        const s = web({ version: 5, totalAmount: 96000, items: [{ ...web().items![0], emptyWeight: 980, amount: 96000 }] });
        return { ...s, slips: [s], voided: [] };
      },
    };
    await resync(book, api as any, () => 'x');
    expect(sent).toEqual([{ no: 39271, base: 4, tare: 980 }]);
    expect(book.rows[0]).toMatchObject({ 状態: SYNCED, version: 5, 系統金額: 96000 });
    expect(driftSlips(await book.readLedger())).toEqual([]);
  });
});

describe('面板につなぐ', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  const html = readFileSync(resolve(__dirname, '../taskpane.html'), 'utf8');
  it('同期の欄を出すたびに数えて黄色で出す・「直す」は台帳を未同期にしてから補発', () => {
    expect(html).toMatch(/<div id="lc-drift" class="drift" role="alert" hidden><span id="lc-drift-t"><\/span><button id="lc-drift-fix" class="btn warn-btn">直す<\/button><\/div>/);
    expect(main).toContain("const drift = driftSlips(rows);");
    expect(main).toContain("$('lc-drift').hidden = !drift.length && !noticeShown;");
    expect(main).toMatch(/\$\('lc-drift-fix'\)\.addEventListener\('click', \(\) => void fixDrift\(\)/);
    // 台帳が手で直された（事件）→ 見回りで食い違いの数が変わったら出し直す（拉回に変化が無くても帯が出る）
    expect(main).toMatch(/const rows = await book\.readLedger\(\);\s+const ready = handWatch\.observe\(handSlips\(rows\), now\);/);
    expect(main).toContain('else if (handWatch.count !== before || driftSlips(rows).length !== driftShown || noticeCount(rows) !== noticeShown) void showPending();');
    expect(main).toContain('driftShown = drift.length;');
    expect(main).toMatch(/async function fixDrift\(\) \{[\s\S]*?await book\.applyChanges\(driftFixChanges\(rows, driftSlips\(rows\)\)\);[\s\S]*?await syncNow\('drift'\);/);
  });
});

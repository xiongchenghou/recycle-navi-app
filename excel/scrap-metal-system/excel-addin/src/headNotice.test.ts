/**
 * A の観察（統括窗 11-24）: 未同期の伝票（手書きの 30 秒・保存の補発）も、送るときは 1 行目の 区分・支払・車号・顧客・日付・税率しか読まず、
 * 下の行の違う値は黙って捨てていた。拦すと伝票が系統に入らない＝営業を止めるので、1 行目で送ったまま「言う」だけ（A の提案）。
 * 送る前も送った後も、面板に「系統には 1 行目の値で入ります／入りました」。揃えたら（系統と違えば）今の drift→「直す」。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { driftFixChanges, driftSlips, headMismatch, headNotices, noticeCount, noticeText } from './drift';
import { PENDING, SYNCED, type Row } from './ledger';
import { resync } from './sync';
import { webSlipRows, type WebSlip } from './webPull';

const H = '仮-ABCDEF-H261124-01';
const hand = (o: Partial<Record<string, unknown>> = {}): Row =>
  ({ 伝票番号: H, 日付: 46343, 区分: '買取', 支払: '現金', 車号: '300さ12-34', 品名: 'アルミサッシ', 総重量: 10, 皮重: 0, ...o } as unknown as Row);
const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00', customerId: 12, customerName: '架空工業',
  plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 192000, region: '品川', operatorName: '山田', remarks: '',
  items: [
    { productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
    { productId: 4, productName: '銅', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
  ], ...o,
});

describe('読み返しの形の違いは違いとしない（A の補測）', () => {
  it("税率 '10' と '10.0'・区分 '買取 ' と '買取'", () => {
    expect(headMismatch([hand({ 税率: '10' }), hand({ 税率: '10.0' })], [H]).size).toBe(0);
    expect(headMismatch([hand({ 区分: '買取' }), hand({ 区分: '買取 ' })], [H]).size).toBe(0);
  });
});

describe('未同期・同期済の伝票で頭の欄が行ごとに違う → 言うだけ（送るのは止めない）', () => {
  it('送る前（手書き・未同期）は before、送った後（同期済・完了）は after。作廃・要確認・要選択は言わない', () => {
    const synced = webSlipRows(web(), '').map((r) => ({ ...r, 金額: 96000, 伝票合計: 192000 }));
    synced[1] = { ...synced[1], 車号: '5678', 送った中身: '' }; // 前の簿の行（指紋なし）＝drift ではない
    const rows = [
      hand(), hand({ 車号: '9999' }),
      hand({ 伝票番号: 'P1', 状態: PENDING }), hand({ 伝票番号: 'P1', 状態: PENDING, 支払: '振込' }),
      ...synced,
      hand({ 伝票番号: 'V', 状態: '作廃' }), hand({ 伝票番号: 'V', 状態: '作廃', 車号: '1' }),
      hand({ 伝票番号: 'C', 状態: '要確認' }), hand({ 伝票番号: 'C', 状態: '要確認', 車号: '1' }),
    ];
    const n = headNotices(rows, driftSlips(rows));
    expect([...n.before]).toEqual([[H, ['車号']], ['P1', ['支払']]]);
    expect([...n.after]).toEqual([['39271', ['車号']]]);
    expect(noticeCount(rows)).toBe(3);
  });
  it('完了（記入済）の伝票も after・同期済と未同期が混ざった伝票（「この伝票を直す」の途中）は before だけ', () => {
    const rows = [
      hand({ 伝票番号: '501', 状態: '完了', version: 2 }), hand({ 伝票番号: '501', 状態: '完了', version: 2, 車号: '1' }),
      hand({ 伝票番号: '502', 状態: SYNCED, version: 2 }), hand({ 伝票番号: '502', 状態: PENDING, version: 2, 車号: '1' }),
    ];
    const n = headNotices(rows, []);
    expect([...n.after.keys()]).toEqual(['501']);
    expect([...n.before.keys()]).toEqual(['502']);
  });
  it('drift の伝票は #1845 の言い方（どの行も同じに）に任せる＝ここでは言わない', () => {
    const rows = webSlipRows(web(), '').map((r) => ({ ...r, 金額: 96000, 伝票合計: 192000 }));
    rows[1] = { ...rows[1], 車号: '5678' };
    expect(driftSlips(rows)).toEqual(['39271']);
    const n = headNotices(rows, driftSlips(rows));
    expect(n.after.size + n.before.size).toBe(0);
  });
  it('言い方: どの値で系統に入るか（入ったか）を言う', () => {
    expect(noticeText({ before: new Map([[H, ['車号']]]), after: new Map([['39271', ['お客様', '備考']]]) })).toBe(
      `同じ伝票で車号が行ごとに違います。系統には 1 行目の値で入ります（No.${H}）\n`
      + '同じ伝票でお客様・備考が行ごとに違います。系統には 1 行目の値で入りました（No.39271）');
    expect(noticeText({ before: new Map(), after: new Map() })).toBe('');
  });
});

describe('送るのは止めない・揃えたら「直す」', () => {
  it('2 行目だけ車号の違う手書き → 1 行目の車号で送られる → 「入りました」。2 行目を 1 行目に揃えたら drift→「直す」で送れる', async () => {
    const b = new MemoryBook();
    b.products = [{ name: 'アルミサッシ', id: 7, unitPrice: 400, dustRate: 0 }];
    b.customers = [{ plateNo: '300さ12-34', name: 'サンプル工業', id: 51 }];
    await b.appendRows([hand({ 単価入力: 400 }), hand({ 単価入力: 400, 車号: '9999' })]);
    const sent: any[] = [];
    const api = {
      createSlip: async (cid: string, s: any) => {
        sent.push(s.plateNo);
        const items = s.items.map((i: any) => ({ ...i, amount: 4000 }));
        const slip = { id: 1, slipNo: 103990, seq: 1, version: 1, totalAmount: 8000, items, customerName: s.customerName, slipType: s.slipType };
        return { slip, slips: [slip], duplicate: false };
      },
    };
    const r = await resync(b, api as any, () => 'cid-h');
    expect(r.sent).toBe(1); // 止めない
    expect(sent).toEqual(['300さ12-34']); // 1 行目の値
    let rows = await b.readLedger();
    expect(rows.every((x) => x.状態 === SYNCED)).toBe(true);
    expect([...headNotices(rows, driftSlips(rows)).after.keys()]).toEqual(['103990']);

    b.rows[1] = { ...b.rows[1], 車号: '300さ12-34' };
    rows = await b.readLedger();
    expect(headNotices(rows, driftSlips(rows)).after.size).toBe(0);
    expect(driftSlips(rows)).toEqual(['103990']);
    expect(driftFixChanges(rows, ['103990']).map((c) => c.idx)).toEqual([0, 1]);
  });
});

describe('面板につなぐ', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  it('黄色の帯は drift か「行ごとに違う」があれば出す・見回りでも数が変われば出し直す', () => {
    expect(main).toContain('const notice = headNotices(rows, drift);');
    expect(main).toContain('noticeShown = notice.before.size + notice.after.size;');
    expect(main).toContain("$('lc-drift').hidden = !drift.length && !noticeShown;");
    expect(main).toContain("mixedText(mixed), noticeText(notice)].filter(Boolean).join('\\n');");
    expect(main).toContain('|| noticeCount(rows) !== noticeShown) void showPending();');
  });
});

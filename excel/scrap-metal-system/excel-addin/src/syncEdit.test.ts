import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { MemoryBook } from './book';
import { CHECK, PENDING, SYNCED } from './ledger';
import { editRows, reopenDraft } from './reopen';
import { resync } from './sync';
import { PICK, webSlipRows, type WebSlip } from './webPull';

/** 「この伝票を直す」の送り方（PUT /excel/slips/{no}・① #1689）と 409 の分け方（大王 11-18 草稿 v3） */
const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00', customerId: 12, customerName: '架空工業',
  plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 96000, region: '品川', operatorName: '山田',
  items: [{ productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 }], ...o,
});
const CID = '0b9e7a52-1111-4222-8333-444455556666';

async function edited(price = 330) {
  const book = new MemoryBook();
  await book.appendRows(webSlipRows(web(), ''));
  const d = reopenDraft(web(), CID);
  d.lines[0].unitPrice = price;
  await book.replaceSlipRows([0], editRows(d, book.rows));
  return book;
}

function fake(o: { server?: WebSlip; put?: (no: number, base: number, slip: any, force: boolean) => any } = {}) {
  const calls: any[] = [];
  const server = o.server ?? web();
  const api = {
    createSlip: async () => { calls.push('create'); throw new Error('作らない'); },
    lookup: async (nos: number[]) => { calls.push(`lookup:${nos}`); return { slips: [server], missing: [] }; },
    updateSlip: async (no: number, base: number, slip: any, force = false) => {
      calls.push({ no, base, force, region: slip.region, operatorName: slip.operatorName, price: slip.items[0].unitPrice });
      if (o.put) return o.put(no, base, slip, force);
      const s = { ...server, version: server.version + 1, totalAmount: 99000, items: [{ ...server.items![0], unitPrice: slip.items[0].unitPrice, amount: 99000, netWeight: 300, dustDeduction: 0 }] };
      return { ...s, slips: [s], voided: [] };
    },
  };
  return { api, calls };
}
const conflict = (diff: any[], server = web({ version: 6 })) =>
  new ApiError(409, 'この伝票は別の端末で変更されています（版 6）', { error: 'VERSION_CONFLICT', diff, server, changedBy: '山田', changedAt: '2026-11-18T11:42:00' });

describe('直しを送る', () => {
  it('版のある未同期 → 系統の今を見てから PUT（作り直さない）。触らない欄は系統の今の値。送れたら同期済・新しい版', async () => {
    const book = await edited();
    const f = fake();
    const r = await resync(book, f.api as any, () => 'x');
    expect(f.calls).toEqual(['lookup:39271', { no: 39271, base: 4, force: false, region: '品川', operatorName: '山田', price: 330 }]);
    expect(book.rows[0]).toMatchObject({ 状態: SYNCED, version: 5, 系統合計: 99000 });
    expect(r.sent).toBe(1);
    expect(r.slips.get(CID)?.slipNo).toBe(39271);
  });
  it('409 で差が空（Web は印刷・記入だけ）: 人に聞かず、系統の版で 1 度だけ送り直す', async () => {
    const book = await edited();
    let n = 0;
    const f = fake({ put: (no, base) => { if (n++ === 0) throw conflict([]); const s = web({ version: base + 1 }); return { ...s, slips: [s] }; } });
    await resync(book, f.api as any, () => 'x');
    expect(f.calls.filter((c: any) => typeof c === 'object').map((c: any) => c.base)).toEqual([4, 6]);
    expect(book.rows[0].状態).toBe(SYNCED);
  });
  it('409 で中身が違う: 要選択（送らない・Web の版が系統に残る）。誰がいつ・何が違うかを返す', async () => {
    const book = await edited();
    const diff = [{ field: 'items[1].unitPrice', excel: 330, server: 340 }];
    const f = fake({ put: () => { throw conflict(diff); } });
    const r = await resync(book, f.api as any, () => 'x');
    expect(book.rows[0].状態).toBe(PICK);
    expect(String(book.rows[0].最後エラー)).toContain('山田');
    expect(r.check).toBe(0);
    expect(r.failed).toBe(0);
    expect(r.conflicts.get(CID)).toMatchObject({ slipNo: 39271, changedBy: '山田', diff });
    expect(String(book.rows[0].最後エラー)).toContain('Web でも直されています');
  });
  it('409 の changedVia が EXCEL: 台帳にも選択窓にも「別の Excel」（Web と書かない）', async () => {
    const book = await edited();
    const diff = [{ field: 'items[1].unitPrice', excel: 330, server: 340 }];
    const e = conflict(diff); (e.body as any).changedVia = 'EXCEL';
    const f = fake({ put: () => { throw e; } });
    const r = await resync(book, f.api as any, () => 'x');
    expect(String(book.rows[0].最後エラー)).toContain('別の Excel でも直されています');
    expect(r.conflicts.get(CID)).toMatchObject({ changedVia: 'EXCEL' });
  });
  it('「Excel の版を使う」: force で送る（後端が監査に残す）', async () => {
    const book = await edited();
    const f = fake();
    await resync(book, f.api as any, () => 'x', { force: new Set([CID]) });
    expect(f.calls[1]).toMatchObject({ force: true });
  });
  it('系統で作廃されていた: 送らずに要確認（打った内容は台帳に残る）', async () => {
    const book = await edited();
    const f = fake({ server: web({ status: 'VOID', version: 5 }) });
    await resync(book, f.api as any, () => 'x');
    expect(f.calls).toEqual(['lookup:39271']);
    expect(book.rows[0]).toMatchObject({ 状態: CHECK, 単価入力: 330 });
    expect(String(book.rows[0].最後エラー)).toContain('作廃');
  });
  it('ほかの 409（紙に出た続き伝票）: 要確認', async () => {
    const book = await edited();
    const f = fake({ put: () => { throw new ApiError(409, '印刷済みの続き伝票があります', { error: 'CONTINUATION_PRINTED' }); } });
    await resync(book, f.api as any, () => 'x');
    expect(book.rows[0].状態).toBe(CHECK);
  });
  it('つながらない: 未同期のまま（次の補発で）', async () => {
    const book = await edited();
    const f = fake();
    f.api.lookup = async () => { throw new TypeError('Failed to fetch'); };
    const r = await resync(book, f.api as any, () => 'x');
    expect(book.rows[0].状態).toBe(PENDING);
    expect(r.offline).toBe(true);
  });
});

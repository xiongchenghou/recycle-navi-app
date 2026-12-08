import { describe, expect, it } from 'vitest';
import { CHECK, PENDING, SYNCED, collectPending, type Row } from './ledger';
import { inLedger } from './model';
import { editRows, editRequest, editSaveError, ledgerBlock, reopenDraft, webBlock } from './reopen';
import { DONE, PICK, VOIDED, webSlipRows, type WebSlip } from './webPull';

/** 大王 11-18「この伝票を直す」: 可改范围＝和 Web 一样（Web が止める状態は後端が止める）。草稿 v3 */
const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00',
  customerId: 12, customerName: '架空工業', plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', remarks: '午後',
  totalAmount: 96000, items: [
    { productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
    { productId: 4, productName: 'ピカ線', grossWeight: 420, emptyWeight: 380, dustRate: 1, weightDeduction: 2, unitPrice: 1240, amount: 46500 },
  ], ...o,
});

describe('台帳のどの行から直せるか', () => {
  const rows = (st: string, no: string | number = 39271): Row[] => [{ 伝票番号: no, 品名: '雑線', 状態: st, version: 4 }];
  it('同期済の正式番号: 直せる（番号を返す）', () => {
    expect(ledgerBlock(rows(SYNCED), 0)).toEqual({ slipNo: 39271 });
  });
  it.each([
    [PENDING, 'まだ系統に送っていません'],
    [CHECK, '要確認'],
    [VOIDED, '作廃'],
    [DONE, 'Web'],
  ])('%s の行は直さない（理由を言う）', (st, word) => {
    expect(ledgerBlock(rows(st), 0).error).toContain(word);
  });
  it('要選択: 直すのではなく「どちらの版か選ぶ」へ', () => {
    expect(ledgerBlock(rows(PICK), 0)).toEqual({ slipNo: 39271, pick: true });
  });
  it('仮番のまま・番号の無い行・台帳の外: 理由を言う', () => {
    expect(ledgerBlock(rows(PENDING, '仮-AB12-003'), 0).error).toBeTruthy();
    expect(ledgerBlock([{ 品名: '雑線' }], 0).error).toBeTruthy();
    expect(ledgerBlock(rows(SYNCED), undefined).error).toContain('行を選んで');
  });
});

describe('系統の今の伝票から、直す下書きを作る', () => {
  it('中身を写し・直し中（台帳に入っていない扱い＝打てる）・版と番号は edit に', () => {
    const d = reopenDraft(web(), 'cid-1');
    expect(inLedger(d)).toBe(false);
    expect(d).toMatchObject({ clientId: 'cid-1', customerId: 12, customerName: '架空工業', plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', remarks: '午後', edit: { slipNo: 39271, baseVersion: 4 } });
    expect(d.lines[1]).toMatchObject({ productId: 4, productName: 'ピカ線', gross: 420, tare: 380, dustRate: 1, weightDeduction: 2, unitPrice: 1240, priceByHand: true });
  });
  it.each([
    [{ status: 'VOID' }, '作廃'],
    [{ status: 'LEDGER_CONFIRMED' }, 'Web'],
    [{ paymentMethod: 'PAY_LATER' }, '後日払い'],
    [{ continuationOfSlipId: 70 }, '続き伝票'],
  ])('Excel では直さない伝票 %o → 理由', (o, word) => {
    expect(webBlock(web(o as Partial<WebSlip>), 1)).toContain(word);
  });
  it('続き伝票の 1 枚目（束が 2 枚以上）も Web で', () => {
    expect(webBlock(web(), 2)).toContain('続き伝票');
    expect(webBlock(web(), 1)).toBeUndefined();
  });
});

describe('直しを送る形', () => {
  it('Excel が触らない欄（地域・分類・かな・担当・日付）は系統の今の値をそのまま返す（Web の値を消さない・差に出さない）', () => {
    const d = reopenDraft(web(), 'cid-1');
    d.lines[1].unitPrice = 1260;
    const cur = { ...web(), region: '品川', plateRegion: '品川', plateClass: '400', plateKana: 'あ', operatorName: '山田' } as WebSlip;
    const req = editRequest(d, cur);
    expect(req).toMatchObject({ region: '品川', plateRegion: '品川', plateClass: '400', plateKana: 'あ', operatorName: '山田', transactionDate: '2026-11-17T15:20:00', customerName: '架空工業', slipNo: null });
    expect(req.items[1]).toMatchObject({ productName: 'ピカ線', unitPrice: 1260 });
  });
});

describe('直しを台帳に書く', () => {
  it('その伝票の行を未同期で書き直す: 番号・元の日付・元の版・clientId はそのまま', () => {
    const d = reopenDraft(web(), 'cid-1');
    d.lines.push({ productName: '真鍮', gross: 60, tare: 8, dustRate: 0, weightDeduction: 0, unitPrice: 700 });
    const old = webSlipRows(web(), '');
    const rs = editRows(d, old);
    expect(rs).toHaveLength(3);
    expect(rs.every((r) => r.伝票番号 === 39271 && r.日付 === '2026-11-17' && r.version === 4 && r.状態 === PENDING && r.clientId === 'cid-1')).toBe(true);
    expect(rs[2]).toMatchObject({ 品名: '真鍮', 単価入力: 700 });
  });
  it('補発が拾う: 版のある正式番号の未同期＝直し（baseVersion）。版の無い数字の未同期（号池の頃）は従来どおり', () => {
    const d = reopenDraft(web(), 'cid-1');
    const rows = editRows(d, webSlipRows(web(), ''));
    const [p] = collectPending(rows, [], []);
    expect(p.problem).toBeUndefined();
    expect(p.baseVersion).toBe(4);
    expect(p.slipNo).toBe(39271);
    const legacy = rows.map((r) => ({ ...r, version: '' }));
    expect(collectPending(legacy, [], [])[0].baseVersion).toBeUndefined();
  });
  it('直しで 7 行を超えた: 保存の前に止める（続き伝票になる直しは Web で・打った内容は標签に残る）', () => {
    const d = reopenDraft(web(), 'cid-1');
    expect(editSaveError(d)).toBeUndefined();
    for (let i = 0; i < 6; i++) d.lines.push({ productName: `品${i}`, gross: 10, tare: 0, dustRate: 0, weightDeduction: 0, unitPrice: 10 });
    expect(editSaveError(d)).toContain('Web');
  });
});

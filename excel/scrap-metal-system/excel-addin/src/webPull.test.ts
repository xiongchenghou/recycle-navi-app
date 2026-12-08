import { describe, expect, it } from 'vitest';
import { planPull, webSlipRows, DONE, VOIDED, PICK, type WebSlip } from './webPull';
import { CHECK, PENDING, SYNCED, type Row } from './ledger';

/**
 * Web → Excel の拉回（統括窗 11-18・大王 草稿第 3 版「照这版做」）。
 * 台帳に無い伝票は足す・同期済は系統の中身で書き直す・作廃は消さずに灰・未同期/要選択/要確認は触らない（補発が 409 で受ける）。
 */
const slip = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 9271, slipNo: 39271, version: 3, status: 'SAVED', transactionDate: '2026-11-18T11:20:00',
  customerId: 12, customerName: '田中工業', plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH',
  remarks: null, taxRate: null, totalAmount: 146400,
  items: [
    { productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
    { productName: 'ピカ線', grossWeight: 420, emptyWeight: 380, dustRate: 0, weightDeduction: 0, unitPrice: 1260, amount: 50400 },
  ],
  ...o,
});
const ledgerOf = (s: WebSlip, set: Row = {}): Row[] => webSlipRows(s, '').map((r) => ({ ...r, ...set }));

describe('台帳に無い伝票（Web で開いた）', () => {
  it('行を台帳の最後に足す・同期済・最後の変更に「Web で新規」', () => {
    const p = planPull([], [slip()], '11:40', () => 'Web');
    expect(p.append).toHaveLength(2);
    expect(p.append[0]).toMatchObject({ 伝票番号: 39271, 品名: '雑線', 総重量: 1280, 皮重: 980, 単価入力: 320, 顧客入力: '田中工業', 顧客ID: 12, 区分: '買取', 支払: '現金', 状態: SYNCED, version: 3, 系統金額: 96000, 系統合計: 146400, 日付: '2026-11-18' });
    expect(p.append[1].最後の変更).toBe('11:40 Web で新規');
  });
  it('作廃の伝票は足さない（見たことのない作廃は台帳に要らない）', () => {
    expect(planPull([], [slip({ status: 'VOID' })], '11:40', () => 'Web').append).toEqual([]);
  });
});

describe('同期済の伝票が Web で直された', () => {
  it('単価が変わった: その伝票の行を系統の中身で差し替え・最後の変更に何が変わったか', () => {
    const before = ledgerOf(slip({ version: 2, items: [slip().items![0], { ...slip().items![1], unitPrice: 1240, amount: 49600 }] }));
    const p = planPull(before, [slip()], '11:42', () => 'Web');
    expect(p.replace).toHaveLength(1);
    expect(p.replace[0].idx).toEqual([0, 1]);
    expect(p.replace[0].rows[1]).toMatchObject({ 単価入力: 1260, version: 3, 状態: SYNCED, 最後の変更: '11:42 Web 単価' });
  });
  it('行が増えた・減った: 差し替え（行数が違っても）', () => {
    const before = ledgerOf(slip({ version: 2, items: [slip().items![0]] }));
    const p = planPull(before, [slip()], '11:42', () => 'Web');
    expect(p.replace[0].idx).toEqual([0]);
    expect(p.replace[0].rows).toHaveLength(2);
    expect(p.replace[0].rows[0].最後の変更).toContain('行');
  });
  it('clientId と仮番は元の行から引き継ぐ（断網で開いた伝票の印）', () => {
    const before = ledgerOf(slip({ version: 2 }), { clientId: 'c-1', 仮番: '仮-AFXULS-008' });
    before[0].単価入力 = 1;
    const p = planPull(before, [slip()], '11:42', () => 'Web');
    expect(p.replace[0].rows.every((r) => r.clientId === 'c-1' && r.仮番 === '仮-AFXULS-008')).toBe(true);
  });
  it('版が同じなら何もしない（自分の保存が戻ってきただけ）', () => {
    const p = planPull(ledgerOf(slip()), [slip()], '11:42', () => 'Excel');
    expect([p.append, p.replace, p.set]).toEqual([[], [], []]);
  });
});

describe('中身は同じで状態だけ（印刷・記入・記入取消）', () => {
  it('記入済 → 状態「完了」・版を進める・行は差し替えない', () => {
    const p = planPull(ledgerOf(slip({ version: 2 })), [slip({ version: 3, status: 'LEDGER_CONFIRMED' })], '11:30', () => 'Web');
    expect(p.replace).toEqual([]);
    expect(p.set.map((c) => c.idx)).toEqual([0, 1]);
    expect(p.set[0].set).toMatchObject({ 状態: DONE, version: 3, 最後の変更: '11:30 Web 記入済' });
  });
  it('印刷済: 同期済のまま・版を進める', () => {
    const p = planPull(ledgerOf(slip({ version: 2 })), [slip({ status: 'PRINTED', printedAt: '2026-11-18T11:31:00' })], '11:31', () => 'Web');
    expect(p.set[0].set).toMatchObject({ 状態: SYNCED, version: 3, 最後の変更: '11:31 Web 印刷済' });
  });
  it('記入取消: 完了 → 同期済', () => {
    const p = planPull(ledgerOf(slip({ version: 2 }), { 状態: DONE }), [slip({ status: 'PRINTED' })], '11:33', () => 'Web');
    expect(p.set[0].set).toMatchObject({ 状態: SYNCED, 最後の変更: '11:33 Web 記入取消' });
  });
});

describe('作廃', () => {
  it('同期済の伝票が Web で作廃: 行は消さない・状態「作廃」・中身はそのまま', () => {
    const p = planPull(ledgerOf(slip({ version: 2 })), [slip({ status: 'VOID' })], '11:38', () => 'Web');
    expect(p.replace).toEqual([]);
    expect(p.set[0].set).toMatchObject({ 状態: VOIDED, version: 3, 最後の変更: '11:38 Web で作廃' });
  });
});

describe('Excel 側に送っていない直しがある伝票は触らない（補発の 409 で選ぶ）', () => {
  for (const st of [PENDING, PICK, CHECK]) {
    it(`状態「${st}」`, () => {
      const p = planPull(ledgerOf(slip({ version: 2 }), { 状態: st }), [slip()], '11:42', () => 'Web');
      expect([p.append, p.replace, p.set]).toEqual([[], [], []]);
    });
  }
});

it('別の Excel で直された: 最後の変更に「別の Excel」', () => {
  const before = ledgerOf(slip({ version: 2 }));
  before[0].単価入力 = 1;
  const p = planPull(before, [slip()], '11:42', () => '別の Excel');
  expect(p.replace[0].rows[0].最後の変更).toMatch(/^11:42 別の Excel /);
});

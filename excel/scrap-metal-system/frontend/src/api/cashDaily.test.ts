import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('./client', () => ({ default: http }));

import { cashDailyApi, cashDailyErrorBody, cashDailyErrorCode } from './cashDaily';
import { countsToDenoms, denomsToCounts, emptyCounts } from '../utils/cashDaily';

beforeEach(() => { Object.values(http).forEach(f => f.mockReset()); });

/** 契約 v1.1（CASH-API-CONTRACT-20261007.md）の路径・本体をそのまま打つこと。ここが食い違うと本物に繋いだ日に 404／400 になる */
describe('現金日結（新）クライアント: 契約どおりの要求', () => {
  it('B 初期資金: PUT /cash/opening に面額つきで送り、DELETE は日付を query で', async () => {
    http.put.mockResolvedValue({ data: { amount: 1000, source: 'MANUAL', hasDenominations: true } });
    await cashDailyApi.putOpening({ date: '2026-10-07', denominations: { yen1000: 1 }, notes: 'メモ' });
    expect(http.put).toHaveBeenCalledWith('/cash/opening', { date: '2026-10-07', denominations: { yen1000: 1 }, notes: 'メモ' });
    http.delete.mockResolvedValue({});
    await cashDailyApi.deleteOpening('2026-10-07');
    expect(http.delete).toHaveBeenCalledWith('/cash/opening', { params: { date: '2026-10-07' } });
  });

  it('C 補充: GET today／POST は「目標枚数」と idempotencyKey・baseVersion を送る', async () => {
    http.get.mockResolvedValue({ data: { date: 'd', version: 3, totals: {}, totalAmount: 0, rows: [] } });
    const today = await cashDailyApi.getReplenishToday('2026-10-07');
    expect(http.get).toHaveBeenCalledWith('/cash/replenish/today', { params: { date: '2026-10-07' } });
    expect(today.version).toBe(3);
    http.post.mockResolvedValue({ data: today });
    const req = { date: '2026-10-07', target: { yen1000: 23 }, idempotencyKey: 'k-1', baseVersion: 3 };
    await cashDailyApi.postReplenish(req);
    expect(http.post).toHaveBeenCalledWith('/cash/replenish', req);
  });

  it('D 下書き: 204 は null／PUT は baseUpdatedAt つき／DELETE は query', async () => {
    http.get.mockResolvedValue({ status: 204, data: '' });
    expect(await cashDailyApi.getDraft('2026-10-07')).toBeNull();
    http.get.mockResolvedValue({ status: 200, data: { date: 'd', payload: { a: 1 }, updatedAt: 't', updatedBy: 'u' } });
    expect((await cashDailyApi.getDraft('2026-10-07'))?.payload).toEqual({ a: 1 });
    http.put.mockResolvedValue({ data: { updatedAt: 't2', updatedBy: 'u' } });
    await cashDailyApi.putDraft({ date: '2026-10-07', payload: { a: 2 }, baseUpdatedAt: 't' });
    expect(http.put).toHaveBeenCalledWith('/cash/settlement-draft', { date: '2026-10-07', payload: { a: 2 }, baseUpdatedAt: 't' });
    http.delete.mockResolvedValue({});
    await cashDailyApi.deleteDraft('2026-10-07');
    expect(http.delete).toHaveBeenCalledWith('/cash/settlement-draft', { params: { date: '2026-10-07' } });
  });

  it('E 結算: POST /cash/count に expectedTotalSeen を載せる。③ と突合は date の query', async () => {
    http.post.mockResolvedValue({ data: { ok: true } });
    await cashDailyApi.postCount({ countDate: '2026-10-07', countedTotal: 300700, expectedTotalSeen: 300700 });
    expect(http.post).toHaveBeenCalledWith('/cash/count', { countDate: '2026-10-07', countedTotal: 300700, expectedTotalSeen: 300700 });
    // 🔴 面額は平らに（後端 DailyCashCount は yen10000… を読む。入れ子だと実測 ¥0 と再計算される・本番副本で実測）
    await cashDailyApi.postCount({ countDate: '2026-10-15', countedTotal: 50500, expectedTotalSeen: 50500, denominations: { yen10000: 5, yen500: 1 } });
    expect(http.post).toHaveBeenLastCalledWith('/cash/count', { countDate: '2026-10-15', countedTotal: 50500, expectedTotalSeen: 50500, yen10000: 5, yen500: 1 });
    http.get.mockResolvedValue({ data: { date: 'd', total: 0, rows: [] } });
    await cashDailyApi.getSpentRows('2026-10-07');
    expect(http.get).toHaveBeenLastCalledWith('/cash/spent-rows', { params: { date: '2026-10-07' } });
    await cashDailyApi.getReconcile('2026-10-07');
    expect(http.get).toHaveBeenLastCalledWith('/cash/reconcile', { params: { date: '2026-10-07' } });
  });
});

describe('エラーの読み方（code で分岐・message は toast 用）', () => {
  const err = (status: number, data: object) => ({ response: { status, data: { status, ...data } } });
  it('code と追加項目（current など）を取り出す。code が無ければ null', () => {
    expect(cashDailyErrorCode(err(409, { code: 'REPLENISH_STALE', current: { version: 4 } }))).toBe('REPLENISH_STALE');
    expect(cashDailyErrorBody<{ current: { version: number } }>(err(409, { code: 'REPLENISH_STALE', current: { version: 4 } }))?.current.version).toBe(4);
    expect(cashDailyErrorCode(err(400, { message: '入力不正' }))).toBeNull();
    expect(cashDailyErrorCode(new Error('network'))).toBeNull();
    expect(cashDailyErrorCode(undefined)).toBeNull();
  });
});

describe('出納帳の取消・確認済み・補記（契約 A・F）', () => {
  it('🔴 取消は理由を JSON 本体で送る（URL に載せない＝アクセスログに理由を残さない・現金 2a の契約）', async () => {
    http.delete.mockResolvedValue({ data: { warning: null } });
    await cashDailyApi.cancelLedgerEntry({ ledgerId: 9001, reason: '二重記入' });
    expect(http.delete).toHaveBeenCalledWith('/cash/ledger/9001', { data: { reason: '二重記入' } });
    expect(JSON.stringify(http.delete.mock.calls[0])).not.toContain('params');
  });
  it('確認済みの印は PUT /cash/ledger/{id}/checked に checked、補記は POST /cash/ledger/supplement に slipId', async () => {
    http.put.mockResolvedValue({ data: {} });
    http.post.mockResolvedValue({ data: {} });
    await cashDailyApi.setLedgerChecked({ ledgerId: 9002, checked: true });
    expect(http.put).toHaveBeenCalledWith('/cash/ledger/9002/checked', { checked: true });
    await cashDailyApi.addLedgerEntry(5003);
    expect(http.post).toHaveBeenCalledWith('/cash/ledger/supplement', { slipId: 5003 });
  });
});

describe('今日の変更', () => {
  it('GET /cash/changes に日付だけ', async () => {
    http.get.mockResolvedValue({ data: { closedAt: null, afterCloseCount: 0, items: [] } });
    await cashDailyApi.getDayChanges('2026-10-18');
    expect(http.get).toHaveBeenCalledWith('/cash/changes', { params: { date: '2026-10-18' } });
  });
});

describe('枚数 ↔ 金種キー（yen2000 は存在しない）', () => {
  it('9 種を 0 も含めて全部送る／戻すと欠けたキーは 0', () => {
    const d = countsToDenoms([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(Object.keys(d)).toEqual(['yen10000', 'yen5000', 'yen1000', 'yen500', 'yen100', 'yen50', 'yen10', 'yen5', 'yen1']);
    expect(d.yen10000).toBe(1);
    expect(d.yen1).toBe(9);
    expect('yen2000' in d).toBe(false);
    expect(denomsToCounts({ yen1000: 20, yen500: 6 })).toEqual([0, 0, 20, 6, 0, 0, 0, 0, 0]);
    expect(denomsToCounts(undefined)).toEqual(emptyCounts());
    expect(denomsToCounts({ yen1000: -5 })[2]).toBe(0);   // 負は 0（画面に負の枚数を持ち込まない）
  });
});

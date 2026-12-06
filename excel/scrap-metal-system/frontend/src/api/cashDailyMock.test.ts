import { describe, expect, it } from 'vitest';
import { createCashDailyMock, MockApiError } from './cashDailyMock';
import { cashDailyErrorBody, cashDailyErrorCode } from './cashDaily';
import { cashDailySampleSeed } from '../utils/cashDailySample';

const D = '2026-10-07';
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e; } throw new Error('失敗するはずが成功した'); };

/** モックが契約 v1.1 の挙動を守っていること（画面がこの挙動で作られるので、モックが嘘だと画面も嘘になる） */
describe('モック: 初期資金（B）', () => {
  it('面額があれば合計は面額から決まる（送った amount は無視）／面額なしは合計のみ（旧形式）', async () => {
    const api = createCashDailyMock();
    const o = await api.putOpening({ date: D, denominations: { yen10000: 2, yen1000: 3 }, amount: 1 });
    expect(o).toMatchObject({ amount: 23_000, source: 'MANUAL', hasDenominations: true });
    const legacy = await api.putOpening({ date: D, amount: 5000 });
    expect(legacy).toMatchObject({ amount: 5000, hasDenominations: false });
    expect(legacy.denominations).toBeUndefined();
  });
  it('yen2000 は 422、負・上限超は 400', async () => {
    const api = createCashDailyMock();
    expect((await fail(api.putOpening({ date: D, denominations: { yen2000: 1 } as never }))) as MockApiError).toMatchObject({ response: { status: 422 } });
    expect((await fail(api.putOpening({ date: D, denominations: { yen1000: -1 } }))) as MockApiError).toMatchObject({ response: { status: 400 } });
    expect((await fail(api.putOpening({ date: D, denominations: { yen1000: 1_000_000 } }))) as MockApiError).toMatchObject({ response: { status: 400 } });
  });
});

describe('モック: 補充（C）', () => {
  const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  it('「総枚数を target にする」差分が 1 行の流水（改大＝正、改小＝負）。version が上がる', async () => {
    const api = createCashDailyMock();
    const a = await api.postReplenish({ date: D, target: { yen1000: 20 }, idempotencyKey: key(1) });
    expect(a).toMatchObject({ version: 1, totalAmount: 20_000 });
    expect(a.rows[0]).toMatchObject({ amount: 20_000, delta: { yen1000: 20 } });
    const b = await api.postReplenish({ date: D, target: { yen1000: 17 }, idempotencyKey: key(2), baseVersion: 1 });
    expect(b.version).toBe(2);
    expect(b.totalAmount).toBe(17_000);
    expect(b.rows[0]).toMatchObject({ amount: -3_000, delta: { yen1000: -3 } });   // 改小は負の流水
    expect(b.rows).toHaveLength(2);
  });
  it('🔴 同じ idempotencyKey の再送は最初の結果（間に別の補充が入っていても二重に動かさない）', async () => {
    const api = createCashDailyMock();
    const first = await api.postReplenish({ date: D, target: { yen500: 4 }, idempotencyKey: key(1) });
    await api.postReplenish({ date: D, target: { yen500: 6 }, idempotencyKey: key(2) });          // 別の人が 2 枚足した
    const again = await api.postReplenish({ date: D, target: { yen500: 4 }, idempotencyKey: key(1) });   // 回線の都合で最初の要求を再送
    expect(again).toEqual(first);                                                                   // 最初の応答をそのまま返す
    const now = await api.getReplenishToday(D);
    expect(now.version).toBe(2);                                                                    // 再送で版も流水も増えない
    expect(now.rows).toHaveLength(2);
    expect(now.totals.yen500).toBe(6);                                                              // 6 枚のまま（4 枚へ戻していない）
  });
  it('差が全 0 なら何も書かない（version も流水も増えない）', async () => {
    const api = createCashDailyMock({ replenish: { counts: [0, 0, 20, 0, 0, 0, 0, 0, 0] } });
    const same = await api.postReplenish({ date: D, target: { yen1000: 20 }, idempotencyKey: key(1) });
    expect(same.version).toBe(0);
    expect(same.rows).toHaveLength(0);
  });
  it('baseVersion が古ければ 409 REPLENISH_STALE ＋ current（最新の本体）', async () => {
    const api = createCashDailyMock();
    await api.postReplenish({ date: D, target: { yen1000: 1 }, idempotencyKey: key(1) });
    const e = await fail(api.postReplenish({ date: D, target: { yen1000: 5 }, idempotencyKey: key(2), baseVersion: 0 }));
    expect(cashDailyErrorCode(e)).toBe('REPLENISH_STALE');
    expect(cashDailyErrorBody<{ current: { version: number } }>(e)?.current.version).toBe(1);
  });
  it('負の target は 409 REPLENISH_NEGATIVE、idempotencyKey 欠落は 400、yen2000 は 422', async () => {
    const api = createCashDailyMock();
    expect(cashDailyErrorCode(await fail(api.postReplenish({ date: D, target: { yen1000: -1 }, idempotencyKey: key(1) })))).toBe('REPLENISH_NEGATIVE');
    expect((await fail(api.postReplenish({ date: D, target: { yen1000: 1 }, idempotencyKey: '' }))) as MockApiError).toMatchObject({ response: { status: 400 } });
    expect((await fail(api.postReplenish({ date: D, target: { yen2000: 1 } as never, idempotencyKey: key(2) }))) as MockApiError).toMatchObject({ response: { status: 422 } });
  });
});

describe('モック: 下書き（D）と結算（E）', () => {
  it('無ければ null／保存→読める／baseUpdatedAt が違えば 409 DRAFT_CONFLICT（current に相手の中身）', async () => {
    const api = createCashDailyMock();
    expect(await api.getDraft(D)).toBeNull();
    const saved = await api.putDraft({ date: D, payload: { counted: [1] } });
    expect((await api.getDraft(D))?.payload).toEqual({ counted: [1] });
    const e = await fail(api.putDraft({ date: D, payload: { counted: [2] }, baseUpdatedAt: '2000-01-01T00:00:00.000' }));
    expect(cashDailyErrorCode(e)).toBe('DRAFT_CONFLICT');
    expect(cashDailyErrorBody<{ current: { payload: unknown; updatedAt: string } }>(e)?.current).toMatchObject({ payload: { counted: [1] }, updatedAt: saved.updatedAt });
    await api.putDraft({ date: D, payload: { counted: [3] }, baseUpdatedAt: saved.updatedAt });   // 正しい基準なら通る
    expect((await api.getDraft(D))?.payload).toEqual({ counted: [3] });
  });
  it('16KB を超える下書きは 400', async () => {
    const api = createCashDailyMock();
    expect((await fail(api.putDraft({ date: D, payload: { big: 'あ'.repeat(6000) } }))) as MockApiError).toMatchObject({ response: { status: 400 } });
  });
  it('結算: サーバが権威的に再計算する。見ていた理論残高と違えば 409 EXPECTED_CHANGED（expectedTotal つき）、差額ありで備考が空なら 400 NOTES_REQUIRED、200 字超は NOTES_TOO_LONG、成功で下書きが消える', async () => {
    const api = createCashDailyMock(cashDailySampleSeed());
    const expected = (await api.getDaySummary(D)).expectedRemaining;     // 300,700
    await api.putDraft({ date: D, payload: { x: 1 } });
    const changed = await fail(api.postCount({ countDate: D, countedTotal: expected, expectedTotalSeen: expected - 1 }));
    expect(cashDailyErrorCode(changed)).toBe('EXPECTED_CHANGED');
    expect(cashDailyErrorBody<{ expectedTotal: number }>(changed)?.expectedTotal).toBe(expected);
    expect(cashDailyErrorCode(await fail(api.postCount({ countDate: D, countedTotal: expected - 100, expectedTotalSeen: expected, notes: '  ' })))).toBe('NOTES_REQUIRED');
    expect(cashDailyErrorCode(await fail(api.postCount({ countDate: D, countedTotal: expected - 100, expectedTotalSeen: expected, notes: 'あ'.repeat(201) })))).toBe('NOTES_TOO_LONG');
    expect(await api.getDraft(D)).not.toBeNull();                                  // 失敗では消えない
    await api.postCount({ countDate: D, countedTotal: expected - 100, expectedTotalSeen: expected, notes: '100 円 1 枚不明' });
    expect(await api.getDraft(D)).toBeNull();
    const closed = (await api.getDaySummary(D)).closed;
    // v3（既定）: ③ は伝票合計（実付 87,720 ＋ 印紙 200）。STEP 1 を押していないので取り出しの記録は空
    expect(closed).toMatchObject({ countedTotal: expected - 100, formulaVersion: 3, notes: '100 円 1 枚不明' });
    expect(closed?.components).toMatchObject({ opening: 302_200, midDeposits: 50_000, purchaseSpent: 87_920, expected, difference: -100 });
    expect(closed?.stamp).toEqual({ total: 200, count: 1, takenBy: null, takenAt: null });
  });
  it('v3 印紙代: summary は伝票合計を引き、印紙代と件数を返す。STEP 1 を押すと current、決算に写り、取り消すと消える', async () => {
    const api = createCashDailyMock(cashDailySampleSeed());
    const before = await api.getDaySummary(D);
    expect(before).toMatchObject({ formulaVersion: 3, purchaseSpent: 87_920, stampDeductionTotal: 200, stampCount: 1 });
    expect(before.stampOut).toBeUndefined();
    expect(await api.markStampOut(D)).toMatchObject({ amount: 200, count: 1, current: true });
    expect((await api.getDaySummary(D)).stampOut).toMatchObject({ amount: 200, current: true });
    await api.clearStampOut(D);
    expect((await api.getDaySummary(D)).stampOut).toBeUndefined();
    await api.markStampOut(D);
    await api.postCount({ countDate: D, countedTotal: before.expectedRemaining, expectedTotalSeen: before.expectedRemaining });
    expect((await api.getDaySummary(D)).closed?.stamp).toMatchObject({ total: 200, count: 1, takenBy: '見本' });
  });
  it('v2 の日を真似る seed は実付額を引き、決算にも印紙代の記録を付けない', async () => {
    const api = createCashDailyMock({ ...cashDailySampleSeed(), formulaVersion: 2 });
    const s = await api.getDaySummary(D);
    expect(s).toMatchObject({ formulaVersion: 2, purchaseSpent: 87_720 });
    await api.postCount({ countDate: D, countedTotal: s.expectedRemaining, expectedTotalSeen: s.expectedRemaining });
    const closed = (await api.getDaySummary(D)).closed;
    expect(closed?.formulaVersion).toBe(2);
    expect(closed?.stamp).toBeUndefined();
  });
});

describe('モック: ② の記録（草稿 v3・V168）', () => {
  const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const D2 = '2026-10-19';
  it('入れる／取り出す／両替を 1 件の記録で。取り出して負になっても止めない（negative で知らせる）', async () => {
    const api = createCashDailyMock();
    const a = await api.postReplenish({ date: D2, kind: 'IN', in: { yen1000: 5 }, idempotencyKey: key(1) });
    expect(a.totals.yen1000).toBe(5);
    const b = await api.postReplenish({ date: D2, kind: 'OUT', out: { yen10000: 2 }, reason: '金庫へ', idempotencyKey: key(2) });
    expect(b.totals.yen10000).toBe(-2);
    expect(b.negative).toContain('yen10000');
    expect(b.rows[0]).toMatchObject({ kind: 'OUT', amount: -20000, notes: '金庫へ' });
    const c = await api.postReplenish({ date: D2, kind: 'EXCHANGE', in: { yen1000: 10 }, out: { yen10000: 1 }, idempotencyKey: key(3) });
    expect(c.rows[0].kind).toBe('EXCHANGE');
    expect(c.rows[0].lines?.map(l => [l.denomination, l.direction, l.count])).toEqual(expect.arrayContaining([['yen1000', 'IN', 10], ['yen10000', 'OUT', 1]]));
    expect(c.inTotals?.yen1000).toBe(15);
    expect(c.outTotals?.yen10000).toBe(3);
    // 同じ鍵の再送は 2 件目を作らない
    const again = await api.postReplenish({ date: D2, kind: 'EXCHANGE', in: { yen1000: 10 }, out: { yen10000: 1 }, idempotencyKey: key(3) });
    expect(again.rows).toHaveLength(3);
    // 片側だけの両替は 400（後端と同じ）・記録は増えない
    await expect(api.postReplenish({ date: D2, kind: 'EXCHANGE', in: { yen1000: 3 }, idempotencyKey: key(4) })).rejects.toMatchObject({ response: { status: 400 } });
    await expect(api.postReplenish({ date: D2, kind: 'EXCHANGE', out: { yen10000: 1 }, idempotencyKey: key(5) })).rejects.toMatchObject({ response: { status: 400 } });
    expect((await api.getReplenishToday(D2)).rows).toHaveLength(3);
  });

  it('行を直す・消す・戻す。消した行は deleted で残り累計から外れる。無い行は LINE_NOT_FOUND', async () => {
    const api = createCashDailyMock();
    const a = await api.postReplenish({ date: D2, kind: 'EXCHANGE', in: { yen1000: 10 }, out: { yen10000: 1 }, idempotencyKey: key(1) });
    const rec = a.rows[0];
    const inLine = rec.lines!.find(l => l.direction === 'IN')!;
    const e = await api.editReplenishLine({ id: rec.id, line: inLine.line, count: 8 });
    expect(e.totals.yen1000).toBe(8);
    const d = await api.deleteReplenishLine({ id: rec.id, line: inLine.line });
    expect(d.totals.yen1000).toBe(0);
    expect(d.rows[0].lines!.find(l => l.line === inLine.line)!.deleted).toBe(true);
    const r = await api.restoreReplenishLine({ id: rec.id, line: inLine.line });
    expect(r.totals.yen1000).toBe(8);
    expect(cashDailyErrorCode(await fail(api.editReplenishLine({ id: rec.id, line: 99, count: 1 })))).toBe('REPLENISH_LINE_NOT_FOUND');
  });

  it('記録を消すと cancelled（戻せる）、戻すと rows へ。変更は新しい順に残り、取り消すと逆の操作が 1 行増える（戻す系は取り消し不可）', async () => {
    const api = createCashDailyMock();
    const a = await api.postReplenish({ date: D2, kind: 'IN', in: { yen1000: 5 }, idempotencyKey: key(1) });
    const id = a.rows[0].id;
    const del = await api.deleteReplenish({ id });
    expect(del.rows.find(x => x.id === id)).toBeUndefined();
    expect(del.cancelled?.find(x => x.id === id)).toMatchObject({ restorable: true });
    expect(del.totals.yen1000).toBe(0);
    const back = await api.restoreReplenish({ id });
    expect(back.rows.find(x => x.id === id)).toBeTruthy();
    expect(back.totals.yen1000).toBe(5);
    expect(back.changes![0]).toMatchObject({ type: 'RESTORE', undoable: false }); // 戻す系は取り消さない（後端と同じ）
    const again = await api.deleteReplenish({ id });
    const last = again.changes![0];
    expect(last).toMatchObject({ type: 'DELETE', undoable: true });
    const undone = await api.undoReplenishChange(last.id);
    expect(undone.totals.yen1000).toBe(5);
    expect(undone.changes!.find(c => c.id === last.id)).toMatchObject({ undone: true, undoable: false });
    expect(undone.changes![0]).toMatchObject({ undoOf: last.id, undoable: false });
    // 済んだ取り消しはもう一度は出来ない
    expect(cashDailyErrorCode(await fail(api.undoReplenishChange(last.id)))).toBe('REPLENISH_UNDO_UNAVAILABLE');
  });
});

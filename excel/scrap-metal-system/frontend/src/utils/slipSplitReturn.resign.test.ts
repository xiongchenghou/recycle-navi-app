import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CounterSession } from '../api/counter';
import { emptySlipFormItem } from '../types';
import { newSplitPlan, setSplitMove } from './slipSplit';
import { confirmSplitPlan, readSplitReturnImpact, resignBeforeSplitChange, revertSplitPlan, runSplitMergeSame, runSplitReturn, splitPlanChanged } from './slipSplitReturn';
import { splitHandoffReady, splitSignedReady } from './slipSplitTurn';
import { withoutVoidedSignature } from './splitVoidedSignature';

const api = vi.hoisted(() => ({
  cancelCounterSession: vi.fn(async () => undefined),
  closeCounterIpad: vi.fn(async () => undefined),
  listCounterSessionsByTab: vi.fn(async () => []),
  releaseCounterSessionFromTab: vi.fn(async () => undefined),
  reopenSplitForResign: vi.fn(async () => undefined),
  getCounterSession: vi.fn(async (id: string) => ({ id, status: 'COMPLETED', signedAt: 'same-signed-at' })),
}));
vi.mock('../api/counter', async importOriginal => ({ ...await importOriginal<typeof import('../api/counter')>(), ...api }));
const close = vi.hoisted(() => ({ releaseCounterTabsForClose: vi.fn(async () => true), completeCounterTabRestore: vi.fn() }));
vi.mock('./counterTabClose', async importOriginal => ({ ...await importOriginal<typeof import('./counterTabClose')>(), ...close }));
const store = vi.hoisted(() => ({
  returnSplitToOrigin: vi.fn(() => true), getTab: vi.fn(), applyTabSplit: vi.fn(() => 1), cancelTabSplit: vi.fn(), setSplitRelay: vi.fn(), dropCounterSignature: vi.fn(),
}));
vi.mock('../stores/useSlipTabStore', () => ({ useSlipTabStore: { getState: () => store } }));
const discarded = vi.hoisted(() => ({ isCounterSessionDiscarded: vi.fn((_tab: string, _id: string) => false) }));
vi.mock('./counterDiscardedSessions', () => ({ discardCounterSession: vi.fn(), ...discarded }));

const first = (o: Partial<CounterSession> = {}) => ({ id: 'first', status: 'COMPLETED', signedAt: '2026-11-05T10:00:00', ...o }) as CounterSession;

beforeEach(() => {
  vi.clearAllMocks();
  api.reopenSplitForResign.mockImplementation(async () => undefined);
  close.releaseCounterTabsForClose.mockImplementation(async () => true);
  discarded.isCounterSessionDiscarded.mockImplementation(() => false);
  store.getTab.mockReset();
  store.getTab.mockImplementation((id: string) => ({ id }));
});

describe('元へ戻す: 1 人目の署名をやり直す（裁定 194）', () => {
  it('🔴 PC が受け取り済みの署名でも開き直す（署名は自動で受け取るので受け取り済みが普通・11-05 実測）', async () => {
    await expect(runSplitReturn('c', 'o', [], [first({ collectedAt: '2026-11-05T10:00:05' })])).resolves.toBe(true);
    expect(api.reopenSplitForResign).toHaveBeenCalledWith('first', null, 'return');
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c');
  });
  it('開けなければ今までの出口：受付を終えて署名を外して戻す', async () => {
    api.reopenSplitForResign.mockImplementation(async () => { throw new Error('attached'); });
    await expect(runSplitReturn('c', 'o', [], [first()])).resolves.toBe(true);
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: true });
  });
  it('🔴 2 人以上が署名していたら開き直さない：全員の受付を終えて署名を外して戻す（1 人だけ開くと残りの署名が残る）', async () => {
    await expect(runSplitReturn('c', 'o', [], [first(), first({ id: 'second' })])).resolves.toBe(true);
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: true });
  });
  it('誰も署名していなければ開き直さない', async () => {
    await runSplitReturn('c', 'o', [], [first({ signedAt: undefined, status: 'PENDING' })]);
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
  });
});

describe('🔴 開き直した直後の古い受付を「署名済み」に数えない（裁定 146⑤・194。11-06 実測: 署名前に iPad を閉じて次のタブへ移り、署名後は接力しなかった）', () => {
  const stale = (id: string) => ({ id, status: 'COMPLETED', signedAt: `signed-${id}`, collectedAt: 'x' }) as CounterSession;
  const handsOff = (s: CounterSession) => splitHandoffReady(withoutVoidedSignature(s));
  const countsSigned = (s: CounterSession) => splitSignedReady(withoutVoidedSignature(s));

  it('分ける: 開き直した後は、手元の古い受付で接力も署名済みも出ない', async () => {
    const s = stale('v-split');
    api.listCounterSessionsByTab.mockImplementationOnce(async () => [s] as never);
    expect(handsOff(s)).toBe(true);
    await expect(resignBeforeSplitChange('o')).resolves.toBe('reopened');
    expect(handsOff(s)).toBe(false);
    expect(countsSigned(s)).toBe(false);
  });
  it('署名し直せば時刻が変わるので接力する', async () => {
    const s = stale('v-again');
    api.listCounterSessionsByTab.mockImplementationOnce(async () => [s] as never);
    await resignBeforeSplitChange('o');
    const again = { ...s, signedAt: 'signed-later' };
    expect(handsOff(again)).toBe(true);
    expect(countsSigned(again)).toBe(true);
  });
  it('開けなかった受付は印を付けない（署名はまだ生きている）', async () => {
    const s = stale('v-refused');
    api.listCounterSessionsByTab.mockImplementationOnce(async () => [s] as never);
    api.reopenSplitForResign.mockImplementation(async () => { throw new Error('attached'); });
    await expect(resignBeforeSplitChange('o')).resolves.toBe('failed');
    expect(handsOff(s)).toBe(true);
  });
  it('元へ戻す: 3 枚のときは組に残るので同じく数えない', async () => {
    const s = stale('v-return');
    await runSplitReturn('c', 'o', [], [s]);
    expect(handsOff(s)).toBe(false);
  });
  it('同じ方でした: 3 枚のときは組に残るので同じく数えない', async () => {
    const s = stale('v-same');
    api.getCounterSession.mockImplementationOnce(async () => s as never);
    await expect(runSplitMergeSame('c', 'v-same', 'second')).resolves.toBe(true);
    expect(handsOff(s)).toBe(false);
  });
  it('🔴 同じ方でした: 1 人目を読めなければ開き直さない（別の方のまま進む）', async () => {
    api.getCounterSession.mockImplementationOnce(async () => { throw new Error('net'); });
    await expect(runSplitMergeSame('c', 'first', 'second')).resolves.toBe(false);
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
  });
  it('署名の無い受付・受付なしはそのまま', () => {
    expect(withoutVoidedSignature(null)).toBeNull();
    expect(withoutVoidedSignature({ id: 'v-none', signedAt: null })).toEqual({ id: 'v-none', signedAt: null });
  });
});

describe('同じ方でした: 併せる順番', () => {
  it('開き直してから枚を併せる', async () => {
    await expect(runSplitMergeSame('c', 'first', 'second')).resolves.toBe(true);
    expect(api.reopenSplitForResign).toHaveBeenCalledWith('first', 'second', 'same');
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { asSame: true });
  });
  it('🔴 開けなければ何も動かさない（別の方のまま進む）', async () => {
    api.reopenSplitForResign.mockImplementation(async () => { throw new Error('attached'); });
    await expect(runSplitMergeSame('c', 'first', 'second')).resolves.toBe(false);
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
  });
});

describe('署名の後に分ける（裁定 146⑤・194）', () => {
  const base = [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', unitPrice: '50' }];
  const plan = setSplitMove(base, newSplitPlan(base), 0, 1, 40);
  const listed = (...s: CounterSession[]) => api.listCounterSessionsByTab.mockImplementation((async () => s) as never);

  it('🔴 署名済みなら受付を開き直してから行を動かす（順が逆だと完了のまま「次の方」へ渡る）', async () => {
    listed(first({ collectedAt: '2026-11-05T10:00:05' }));
    const order: string[] = [];
    api.reopenSplitForResign.mockImplementation(async () => { order.push('reopen'); });
    store.applyTabSplit.mockImplementation(() => { order.push('apply'); return 1; });
    await expect(confirmSplitPlan('o', undefined, plan)).resolves.toEqual({ born: 1, resign: 'reopened' });
    expect(api.reopenSplitForResign).toHaveBeenCalledWith('first', null, 'return');
    expect(order).toEqual(['reopen', 'apply']);
    expect(store.setSplitRelay).toHaveBeenCalledWith('o', { splitSignedSession: undefined, splitHandedSession: undefined });
    expect(store.dropCounterSignature).not.toHaveBeenCalled();
  });

  describe('🔴 同じ tabId に残った前の客の受付は開き直さない（A 審 #1348 F1）', () => {
    const prev = first({ id: 'prev', customerId: 111, plateNo: '1111', collectedAt: '2026-11-05T10:00:05' });
    const untouched = () => {
      expect(api.reopenSplitForResign).not.toHaveBeenCalled();
      expect(api.closeCounterIpad).not.toHaveBeenCalled();
      expect(api.cancelCounterSession).not.toHaveBeenCalled();
      expect(store.dropCounterSignature).not.toHaveBeenCalled();
    };
    it('捨てた受付は数えない', async () => {
      listed(prev);
      discarded.isCounterSessionDiscarded.mockImplementation((_tab, id) => id === 'prev');
      await expect(resignBeforeSplitChange('o')).resolves.toBe('none');
      expect(discarded.isCounterSessionDiscarded).toHaveBeenCalledWith('o', 'prev');
      untouched();
    });
    it('車号が違う受け取り済みは数えない', async () => {
      listed(prev);
      store.getTab.mockReturnValue({ plateNo: '2222' });
      await expect(resignBeforeSplitChange('o')).resolves.toBe('none');
      expect(store.getTab).toHaveBeenCalledWith('o');
      untouched();
    });
    it('顧客が違う受け取り済みは数えない・今の客の署名前の受付を PC から消さない', async () => {
      listed(first({ id: 'now', customerId: 222, status: 'IN_PROGRESS', signedAt: undefined }), prev);
      store.getTab.mockReturnValue({ customerId: 222 });
      api.reopenSplitForResign.mockImplementation(async () => { throw new Error('attached'); });
      await expect(resignBeforeSplitChange('o')).resolves.toBe('none');
      untouched();
    });
    it('絞った後の 1 件を開き直す（前の客と今の客の署名が並んでも 2 件と数えない）', async () => {
      listed(prev, first({ id: 'now', customerId: 222 }));
      store.getTab.mockReturnValue({ customerId: 222 });
      await expect(resignBeforeSplitChange('o')).resolves.toBe('reopened');
      expect(api.reopenSplitForResign).toHaveBeenCalledWith('now', null, 'return');
      expect(api.reopenSplitForResign).toHaveBeenCalledTimes(1);
    });
    it('受け取り前の署名は今の客として開き直す（判定は再読込の復元と同じ・リセットはまだ客が触っている受付を残す）', async () => {
      listed(first({ id: 'signing', customerId: 111, plateNo: '1111' }));
      store.getTab.mockReturnValue({ plateNo: '2222', customerId: 222 });
      await expect(resignBeforeSplitChange('o')).resolves.toBe('reopened');
      expect(api.reopenSplitForResign).toHaveBeenCalledWith('signing', null, 'return');
    });
    it('元へ戻すも同じ: 前の客の受付を開き直さない・閉じない・署名を外さない', async () => {
      store.getTab.mockReturnValue({ plateNo: '2222' });
      await expect(runSplitReturn('c', 'o', [], [prev])).resolves.toBe(true);
      expect(api.reopenSplitForResign).not.toHaveBeenCalled();
      expect(api.closeCounterIpad).not.toHaveBeenCalled();
      expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: false });
    });
    it('元へ戻す札: 前の客の署名を「元の署名が使えなくなる」と言わない', async () => {
      store.getTab.mockReturnValue({ plateNo: '2222' });
      api.listCounterSessionsByTab.mockImplementation((async (id: string) => id === 'o' ? [prev] : []) as never);
      const { origin, impact } = await readSplitReturnImpact('c', 'o');
      expect(origin).toEqual([]);
      expect(impact.originSigned).toBe(false);
    });
  });

  it('🔴 署名の前は触らない・法人の速い受付も触らない・取り消した受付も数えない', async () => {
    listed({ id: 'a', status: 'IN_PROGRESS' } as CounterSession);
    await expect(resignBeforeSplitChange('o')).resolves.toBe('none');
    listed(first({ receptionMode: 'CORPORATE_QUICK' }));
    await expect(resignBeforeSplitChange('o')).resolves.toBe('none');
    listed(first({ status: 'CANCELLED' }));
    await expect(resignBeforeSplitChange('o')).resolves.toBe('none');
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(store.dropCounterSignature).not.toHaveBeenCalled();
  });

  it('🔴 開けなくても分ける: 古い署名をタブから捨て、受付は閉じて、店員へ知らせる', async () => {
    listed(first());
    api.reopenSplitForResign.mockImplementation(async () => { throw new Error('busy'); });
    await expect(confirmSplitPlan('o', undefined, plan)).resolves.toEqual({ born: 1, resign: 'failed' });
    expect(store.applyTabSplit).toHaveBeenCalledWith('o', plan);
    expect(api.closeCounterIpad).toHaveBeenCalledWith('first');
    expect(store.dropCounterSignature).toHaveBeenCalledWith('o');
  });

  it('🔴 署名が 2 件あればどちらか決めない（開き直さず同じ出口）', async () => {
    listed(first(), first({ id: 'two' }));
    await expect(resignBeforeSplitChange('o')).resolves.toBe('failed');
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(store.dropCounterSignature).toHaveBeenCalledWith('o');
  });

  it('🔴 受付の一覧が読めなくても分ける（署名は捨てず、店員へ知らせる）', async () => {
    api.listCounterSessionsByTab.mockImplementation((async () => { throw new Error('net'); }) as never);
    await expect(confirmSplitPlan('o', undefined, plan)).resolves.toEqual({ born: 1, resign: 'failed' });
    expect(store.dropCounterSignature).not.toHaveBeenCalled();
  });

  it('🔴 同じ分け方で確定し直しただけなら署名を残す。分け方が変わればやり直す', async () => {
    listed(first());
    const prev = { base, plan };
    expect(splitPlanChanged(undefined, plan)).toBe(true);
    await expect(confirmSplitPlan('o', prev, plan)).resolves.toEqual({ born: 1, resign: 'none' });
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    const other = setSplitMove(base, plan, 0, 1, 30);
    await expect(confirmSplitPlan('o', prev, other)).resolves.toEqual({ born: 1, resign: 'reopened' });
  });

  it('🔴 元に戻すも行が変わるので署名をやり直し、そのあと表を戻す', async () => {
    listed(first());
    const order: string[] = [];
    api.reopenSplitForResign.mockImplementation(async () => { order.push('reopen'); });
    store.cancelTabSplit.mockImplementation(() => { order.push('cancel'); });
    await expect(revertSplitPlan('o')).resolves.toBe('reopened');
    expect(order).toEqual(['reopen', 'cancel']);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CounterSession } from '../api/counter';
import { mergeSplitBack, splitReturnVoidNos } from './slipSplit';
import { splitSameTarget } from './slipSplitTurn';
import { emptySlipFormItem } from '../types';
import { readSplitReturnImpact, runSplitReturn, splitReturnImpact } from './slipSplitReturn';
import { withoutVoidedSignature } from './splitVoidedSignature';

const api = vi.hoisted(() => ({
  cancelCounterSession: vi.fn(async () => undefined),
  closeCounterIpad: vi.fn(async () => undefined),
  listCounterSessionsByTab: vi.fn(async (_id: string) => [] as CounterSession[]),
  releaseCounterSessionFromTab: vi.fn(async () => undefined),
  reopenSplitForResign: vi.fn(async () => undefined),
  reopenSplitAndVoid: vi.fn(async (..._args: unknown[]) => undefined),
  getCounterDetailsReceipt: vi.fn(async (_id: number) => null as { id: string; status: string } | null),
  getCounterSession: vi.fn(async (id: string) => ({ id, status: 'COMPLETED', signedAt: 'signed-at' as string | null })),
}));
vi.mock('../api/counter', async importOriginal => ({ ...await importOriginal<typeof import('../api/counter')>(), ...api }));
const slips = vi.hoisted(() => ({
  delete: vi.fn(async (_id: number, _reason?: string, _operator?: string, _opts?: object) => undefined),
  assertUnprinted: vi.fn(async (_ids: number[]) => undefined),
}));
vi.mock('../api/slips', () => ({ slipApi: slips }));
const close = vi.hoisted(() => ({ releaseCounterTabsForClose: vi.fn(async () => true), completeCounterTabRestore: vi.fn() }));
vi.mock('./counterTabClose', async importOriginal => ({ ...await importOriginal<typeof import('./counterTabClose')>(), ...close }));
const store = vi.hoisted(() => ({
  returnSplitToOrigin: vi.fn((_id: string, _opts?: object) => true), getTab: vi.fn(),
  setSlipStatus: vi.fn(), setContinuationSlipStatus: vi.fn(), updateTabFields: vi.fn(),
}));
vi.mock('../stores/useSlipTabStore', () => ({ useSlipTabStore: { getState: () => store } }));
vi.mock('../stores/useAuthStore', () => ({ useAuthStore: { getState: () => ({ operatorName: '受付太郎' }) } }));
vi.mock('./counterDiscardedSessions', () => ({ discardCounterSession: vi.fn(), isCounterSessionDiscarded: vi.fn(() => false) }));

const savedChild = { id: 'c', savedSlipId: 22, savedSlipNo: 9022, slipStatus: 'SAVED', operatorName: '入力者' };
const savedOrigin = { id: 'o', savedSlipId: 11, savedSlipNo: 9011, slipStatus: 'SAVED' };
const tabs = (c: object, o: object) => store.getTab.mockImplementation((id: string) => (id === 'c' ? c : id === 'o' ? o : undefined));

beforeEach(() => {
  vi.clearAllMocks();
  api.reopenSplitForResign.mockImplementation(async () => undefined);
  api.reopenSplitAndVoid.mockImplementation(async () => undefined);
  api.getCounterSession.mockImplementation(async (id: string) => ({ id, status: 'COMPLETED', signedAt: 'signed-at' }));
  slips.delete.mockImplementation(async () => undefined);
  slips.assertUnprinted.mockImplementation(async () => undefined);
  close.releaseCounterTabsForClose.mockImplementation(async () => true);
  store.returnSplitToOrigin.mockImplementation(() => true);
  tabs(savedChild, savedOrigin);
});

describe('保存した後で元へ戻す（裁定 194）', () => {
  it('🔴 札の情報: 枚の番号を見せる・作廃済みは数えない・伝票に結ばれた署名も署名として数える', () => {
    expect(splitReturnVoidNos({ ...savedChild, continuationSlips: [{ slipNo: 9023, status: 'SAVED' }, { slipNo: 9024, status: 'VOID' }] })).toEqual(['9022', '9023']);
    expect(splitReturnVoidNos({ ...savedChild, slipStatus: 'VOID' })).toEqual([]);
    const bound = { id: 'first', status: 'COMPLETED' } as const;
    expect(splitReturnImpact([], [], { child: null, origin: bound }).originSigned).toBe(true);
    expect(splitReturnImpact([], [], { child: null, origin: bound }).needsCard).toBe(true);
    expect(splitReturnImpact([], [], { child: bound, origin: null }).childSession).toBe(true);
    const noOne = splitReturnImpact([], [], undefined, ['9022']);
    expect(noOne.needsCard).toBe(true);
    expect(noOne.voidNos).toEqual(['9022']);
    expect(noOne.originSigned).toBe(false);
  });

  it('🔴 伝票に結ばれた受付は伝票から引く（タブの一覧には出ない）', async () => {
    api.getCounterDetailsReceipt.mockImplementation(async id => (id === 11 ? { id: 'first', status: 'COMPLETED' } : null));
    const read = await readSplitReturnImpact('c', 'o');
    expect(api.getCounterDetailsReceipt).toHaveBeenCalledWith(11);
    expect(read.bound.origin?.id).toBe('first');
    expect(read.impact.voidNos).toEqual(['9022']);
    expect(read.impact.originSigned).toBe(true);
  });
  it('未保存の枚・作廃した元の枚は伝票を引かない', async () => {
    tabs({ id: 'c' }, { id: 'o', savedSlipId: 11, slipStatus: 'VOID' });
    api.getCounterDetailsReceipt.mockClear();
    await readSplitReturnImpact('c', 'o');
    expect(api.getCounterDetailsReceipt).not.toHaveBeenCalled();
  });

  it('🔴 作廃の後で受付を閉じられなくても、押し直せば同じ受付を閉じてから行を動かす（iPad に残さない）', async () => {
    const bound = { id: 'second', status: 'COMPLETED' };
    api.getCounterDetailsReceipt.mockImplementation(async id => (id === 22 ? bound : null));
    api.closeCounterIpad.mockImplementationOnce(async () => { throw new Error('通信失敗'); });
    const first = await readSplitReturnImpact('c', 'o');
    await expect(runSplitReturn('c', 'o', first.child, first.origin, first.bound)).resolves.toBe(false);
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
    tabs({ ...savedChild, slipStatus: 'VOID' }, savedOrigin);
    api.closeCounterIpad.mockClear();
    const again = await readSplitReturnImpact('c', 'o');
    expect(again.bound.child?.id).toBe('second');
    await expect(runSplitReturn('c', 'o', again.child, again.origin, again.bound)).resolves.toBe(true);
    expect(api.closeCounterIpad).toHaveBeenCalledWith('second');
    expect(store.returnSplitToOrigin).toHaveBeenCalledTimes(1);
  });

  it('🔴 開き直せたら元のタブに受付を読み直させる（再読込した PC は結び付いていた受付を持っていない）', async () => {
    const order: string[] = [];
    api.reopenSplitAndVoid.mockImplementation(async () => { order.push('reopen'); });
    store.updateTabFields.mockImplementation((id: string, patch: Record<string, unknown>) => { if (patch.counterRestoreAt) order.push(`restore:${id}`); });
    store.returnSplitToOrigin.mockImplementation(() => { order.push('merge'); return true; });
    await runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'first', status: 'COMPLETED' } });
    expect(order).toEqual(['reopen', 'restore:o', 'merge']);
    order.length = 0;
    api.reopenSplitAndVoid.mockImplementation(async () => { throw new Error('iPad は次'); });
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'first', status: 'COMPLETED' } })).rejects.toThrow('iPad は次');
    expect(order).toEqual([]);
  });

  it('🔴 元の開き直しと枚の作廃を 1 つの取引で頼み、それから行を動かす（大王 11-06・A 審 #1344 意見 3）', async () => {
    tabs({ ...savedChild, continuationSlips: [{ slipId: 23, slipNo: 9023, status: 'SAVED' }, { slipId: 24, slipNo: 9024, status: 'VOID' }] }, savedOrigin);
    const order: string[] = [];
    api.reopenSplitAndVoid.mockImplementation(async () => { order.push('reopen+void'); });
    store.setSlipStatus.mockImplementation(() => { order.push('mark'); });
    store.returnSplitToOrigin.mockImplementation(() => { order.push('merge'); return true; });
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'first', status: 'COMPLETED' } })).resolves.toBe(true);
    expect(order).toEqual(['reopen+void', 'mark', 'merge']);
    expect(api.reopenSplitAndVoid).toHaveBeenCalledWith('first', null, [23, 22], expect.stringContaining('元の伝票へ戻した'), '受付太郎');
    expect(slips.delete).not.toHaveBeenCalled();
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(store.setSlipStatus).toHaveBeenCalledWith('c', 'VOID');
    expect(store.setContinuationSlipStatus).toHaveBeenCalledWith('c', 23, 'VOID');
    expect(store.setContinuationSlipStatus).not.toHaveBeenCalledWith('c', 24, 'VOID');
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c');
  });

  it('🔴 作廃を断られたらサーバの言葉で止まる・行も受付も動かない', async () => {
    slips.delete.mockImplementation(async () => { throw new Error('支払があります'); });
    await expect(runSplitReturn('c', 'o', [], [])).rejects.toThrow('支払があります');
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
    expect(close.releaseCounterTabsForClose).not.toHaveBeenCalled();
    expect(store.setSlipStatus).not.toHaveBeenCalled();
  });

  it('🔴 伝票に結ばれた署名を開けなければ行を動かさない（旧い署名を変わった明細に残さない・旧い出口へ行かない）', async () => {
    api.reopenSplitAndVoid.mockImplementation(async () => { throw new Error('iPad は次のお客様の受付中'); });
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'first', status: 'COMPLETED' } })).rejects.toThrow('iPad は次');
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
    expect(api.closeCounterIpad).not.toHaveBeenCalled();
  });

  it('🔴 伝票に結ばれた元を開けなければ枚を作廃しない（大王 11-06「开不了就什么都不动」）', async () => {
    api.reopenSplitAndVoid.mockImplementation(async () => { throw new Error('印刷済みのため変更できません'); });
    await expect(runSplitReturn('c', 'o', [], [], { child: { id: 'second', status: 'IN_PROGRESS' }, origin: { id: 'first', status: 'COMPLETED' } })).rejects.toThrow('印刷済み');
    expect(slips.delete).not.toHaveBeenCalled();
    expect(store.setSlipStatus).not.toHaveBeenCalled();
    expect(api.cancelCounterSession).not.toHaveBeenCalled();
    expect(close.releaseCounterTabsForClose).not.toHaveBeenCalled();
    expect(store.updateTabFields).not.toHaveBeenCalled();
  });
  it('🔴 署名の時刻を読めなければ作廃もしない（読むのは作廃より前）', async () => {
    api.getCounterSession.mockImplementation(async () => { throw new Error('network'); });
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'first', status: 'COMPLETED' } })).rejects.toThrow('network');
    expect(api.reopenSplitAndVoid).not.toHaveBeenCalled();
    expect(slips.delete).not.toHaveBeenCalled();
  });
  it('🔴 タブ上の署名でも、枚を作廃する便で開けなければ何も動かさない・今までの出口へ行かない', async () => {
    const signed = { id: 'first', status: 'COMPLETED', signedAt: 'x' } as CounterSession;
    api.reopenSplitAndVoid.mockImplementation(async () => { throw new Error('iPad は次のお客様の受付中'); });
    await expect(runSplitReturn('c', 'o', [], [signed])).rejects.toThrow('iPad は次');
    expect(slips.delete).not.toHaveBeenCalled();
    expect(api.closeCounterIpad).not.toHaveBeenCalled();
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
  });
  it('🔴 走っている 2 人目は開き直しと同じ取引で取り消す（iPad の生きた受付は 1 つ）・後から二重に取り消さない', async () => {
    const live = { id: 'second', status: 'IN_PROGRESS' as const };
    const child = [live as CounterSession];
    await expect(runSplitReturn('c', 'o', child, [], { child: live, origin: { id: 'first', status: 'COMPLETED' } })).resolves.toBe(true);
    expect(api.reopenSplitAndVoid).toHaveBeenCalledWith('first', 'second', [22], expect.any(String), '受付太郎');
    expect(api.cancelCounterSession).not.toHaveBeenCalled();
    expect(close.completeCounterTabRestore).toHaveBeenCalledWith('c', [expect.objectContaining({ id: 'second', status: 'CANCELLED' })]);
  });
  it('🔴 タブ上の署名を開き直す便でも 2 人目は同じ取引で取り消し、後から終わらせ直さない', async () => {
    const signed = { id: 'first', status: 'COMPLETED', signedAt: 'x' } as CounterSession;
    const live = { id: 'second', status: 'PENDING' } as CounterSession;
    await expect(runSplitReturn('c', 'o', [live], [signed], { child: live, origin: null })).resolves.toBe(true);
    expect(api.reopenSplitAndVoid).toHaveBeenCalledWith('first', 'second', [22], expect.any(String), '受付太郎');
    expect(store.setSlipStatus).toHaveBeenCalledWith('c', 'VOID');
    expect(api.cancelCounterSession).not.toHaveBeenCalled();
    expect(close.completeCounterTabRestore).toHaveBeenCalledWith('c', [expect.objectContaining({ id: 'second', status: 'CANCELLED' })]);
  });
  it('開けなかった 2 人目は取り消されていないので、今まで通り片づける（枚を作廃しない便の今までの出口）', async () => {
    tabs({ id: 'c' }, { id: 'o' });
    const signed = { id: 'first', status: 'COMPLETED', signedAt: 'x' } as CounterSession;
    const live = { id: 'second', status: 'PENDING' } as CounterSession;
    api.reopenSplitForResign.mockImplementation(async () => { throw new Error('attached'); });
    await expect(runSplitReturn('c', 'o', [live], [signed], { child: live, origin: null })).resolves.toBe(true);
    expect(close.completeCounterTabRestore).toHaveBeenCalledWith('c', [live]);
    expect(api.cancelCounterSession).toHaveBeenCalledWith('second', 'SPLIT_RETURN');
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: true });
  });
  it('🔴 作廃を断られたら何も動いていない: 署名を覚え直さない・読み直さない・2 人目を取り消し済みと読まない・行も動かさない（A 審 #1344 意見 3）', async () => {
    const live = { id: 'second', status: 'IN_PROGRESS' as const };
    api.reopenSplitAndVoid.mockImplementation(async () => { throw new Error('支払があります'); });
    await expect(runSplitReturn('c', 'o', [live as CounterSession], [], { child: live, origin: { id: 'kept-signature', status: 'COMPLETED' } })).rejects.toThrow('支払があります');
    expect(store.updateTabFields).not.toHaveBeenCalled();
    expect(store.setSlipStatus).not.toHaveBeenCalled();
    expect(withoutVoidedSignature({ id: 'kept-signature', signedAt: 'signed-at' })).toEqual({ id: 'kept-signature', signedAt: 'signed-at' });
    expect(close.completeCounterTabRestore).not.toHaveBeenCalled();
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
    expect(close.releaseCounterTabsForClose).not.toHaveBeenCalled();
  });
  it('🔴 署名済みが 2 つ以上なら開き直さず、紙の確認つきで作廃して署名を全部外す（どれを開くか決められない・A 審 #1344 意見 2）', async () => {
    const a = { id: 'a', status: 'COMPLETED', signedAt: 'x' } as CounterSession;
    const b = { id: 'b', status: 'COMPLETED', signedAt: 'y' } as CounterSession;
    await expect(runSplitReturn('c', 'o', [], [a, b])).resolves.toBe(true);
    expect(api.reopenSplitAndVoid).not.toHaveBeenCalled();
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(slips.delete).toHaveBeenCalledWith(22, expect.any(String), '受付太郎', { unprintedOnly: true });
    expect(api.closeCounterIpad).toHaveBeenCalledWith('a');
    expect(api.closeCounterIpad).toHaveBeenCalledWith('b');
    expect(store.returnSplitToOrigin).toHaveBeenCalledWith('c', { dropSignature: true });
  });
  it('🔴 作廃は「紙が出ていない時だけ」で頼む（タブの状態はサーバと違うことがある）', async () => {
    await runSplitReturn('c', 'o', [], []);
    expect(slips.delete).toHaveBeenCalledWith(22, expect.any(String), '受付太郎', { unprintedOnly: true });
  });
  it('🔴 札を出す前にサーバで印刷を確かめる: 他の端末で印刷された枚は読む時点で止まる（A 審 #1344 意見 2）', async () => {
    tabs({ ...savedChild, continuationSlips: [{ slipId: 23, slipNo: 9023, status: 'SAVED' }, { slipId: 24, slipNo: 9024, status: 'VOID' }] },
      { ...savedOrigin, continuationSlips: [{ slipId: 12, slipNo: 9012, status: 'SAVED' }] });
    slips.assertUnprinted.mockImplementation(async () => { throw new Error('No.9022 は印刷済みです'); });
    await expect(readSplitReturnImpact('c', 'o')).rejects.toThrow('印刷済み');
    expect([...slips.assertUnprinted.mock.calls[0][0]].sort((a, b) => a - b)).toEqual([11, 12, 22, 23]);
  });
  it('未保存の枚と元ならサーバに聞かない（今までどおり止めない）・作廃済みの枚は聞かない', async () => {
    tabs({ id: 'c' }, { id: 'o' });
    await readSplitReturnImpact('c', 'o');
    tabs({ ...savedChild, slipStatus: 'VOID' }, { id: 'o' });
    await readSplitReturnImpact('c', 'o');
    expect(slips.assertUnprinted).not.toHaveBeenCalled();
  });

  it('作廃済みなら押し直しで作廃を繰り返さず続きから進む', async () => {
    tabs({ ...savedChild, slipStatus: 'VOID' }, savedOrigin);
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'first', status: 'COMPLETED' } })).resolves.toBe(true);
    expect(slips.delete).not.toHaveBeenCalled();
    expect(api.reopenSplitAndVoid).not.toHaveBeenCalled();
    expect(api.reopenSplitForResign).toHaveBeenCalledWith('first', null, 'return');
  });

  it('🔴 伝票に結ばれた署名を開き直したら、手元の古い受付を「署名済み」と読まない（A 審 #1344・開き直す前の時刻で覚える）', async () => {
    let reopened = false;
    api.getCounterSession.mockImplementation(async (id: string) => ({ id, status: 'COMPLETED', signedAt: reopened ? null : 'old-signed-at' }));
    api.reopenSplitAndVoid.mockImplementation(async () => { reopened = true; });
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'bound-old', status: 'COMPLETED' } })).resolves.toBe(true);
    expect(withoutVoidedSignature({ id: 'bound-old', signedAt: 'old-signed-at' })).toBeNull();
    expect(withoutVoidedSignature({ id: 'bound-old', signedAt: 'new-signed-at' })).toEqual({ id: 'bound-old', signedAt: 'new-signed-at' });
  });

  it('🔴 署名の時刻を読めなければ開き直さず行も動かさない（押し直せる）', async () => {
    api.getCounterSession.mockImplementation(async () => { throw new Error('network'); });
    await expect(runSplitReturn('c', 'o', [], [], { child: null, origin: { id: 'bound-unread', status: 'COMPLETED' } })).rejects.toThrow('network');
    expect(api.reopenSplitAndVoid).not.toHaveBeenCalled();
    expect(store.returnSplitToOrigin).not.toHaveBeenCalled();
  });

  it('🔴 前の客の受付は署名に数えない・伝票に結ばれた受付は残す（A 審 #1348 F1 と併せて）', async () => {
    const previous = { id: 'previous', status: 'COMPLETED', signedAt: 'x', collectedAt: '2026-11-05T10:00:00', plateNo: '1111' } as CounterSession;
    tabs(savedChild, { ...savedOrigin, plateNo: '2222' });
    api.listCounterSessionsByTab.mockImplementation(async (id: string) => (id === 'o' ? [previous] : []));
    api.getCounterDetailsReceipt.mockImplementation(async (slipId: number) => (slipId === 11 ? { id: 'bound', status: 'COMPLETED' } : null));
    const read = await readSplitReturnImpact('c', 'o');
    expect(read.origin).toEqual([]);
    expect(read.bound.origin?.id).toBe('bound');
    api.listCounterSessionsByTab.mockImplementation(async () => []);
    api.getCounterDetailsReceipt.mockImplementation(async () => null);
    await expect(runSplitReturn('c', 'o', [], [previous])).resolves.toBe(true);
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(api.closeCounterIpad).not.toHaveBeenCalled();
  });

  it('🔴 枚の受付は終わらせる・同じ受付を元と共有していたら終わらせない', async () => {
    await runSplitReturn('c', 'o', [], [], { child: { id: 'second', status: 'COMPLETED' }, origin: null });
    expect(api.closeCounterIpad).toHaveBeenCalledWith('second');
    api.closeCounterIpad.mockClear();
    await runSplitReturn('c', 'o', [], [], { child: { id: 'first', status: 'COMPLETED' }, origin: { id: 'first', status: 'COMPLETED' } });
    expect(api.closeCounterIpad).not.toHaveBeenCalled();
  });

  it('🔴 印刷済み・保存中・販売は作廃に進まない', async () => {
    for (const [c, o] of [
      [{ ...savedChild, slipStatus: 'PRINTED' }, savedOrigin],
      [savedChild, { ...savedOrigin, slipStatus: 'PRINTED' }],
      [{ ...savedChild, saving: true }, savedOrigin],
      [savedChild, { ...savedOrigin, saving: true }],
      [savedChild, { ...savedOrigin, slipType: 'SALE' }],
    ]) {
      tabs(c, o);
      await expect(runSplitReturn('c', 'o', [], [])).resolves.toBe(false);
    }
    expect(slips.delete).not.toHaveBeenCalled();
  });

  it('🔴 併せた行は別の枚の行 id を持たない（持つと保存が他の伝票の行を指す）', () => {
    const row = (o: object) => ({ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', unitPrice: '10', amount: '1000', netWeight: '100', ...o });
    const merged = mergeSplitBack([row({ itemId: 1 })], [row({ productName: '銅', itemId: 2 })]);
    expect(merged.map(r => r.itemId)).toEqual([1, undefined]);
  });

  it('🔴 保存した枚は「同じ方でした」で黙って併せない（作廃は札を通す）・未保存なら併せる', () => {
    const origin = { id: 'o', splitGen: 'g', split: { parties: [] } as never, splitSignedSession: 'first', savedSlipId: 11, slipStatus: 'SAVED' };
    const child = { id: 'c', splitOrigin: { tabId: 'o', part: 1, gen: 'g', party: 'OTHER_PERSONAL' as const } };
    expect(splitSameTarget([origin, child], 'c')).toEqual({ originId: 'o', firstSessionId: 'first' });
    expect(splitSameTarget([origin, { ...child, savedSlipId: 22, slipStatus: 'SAVED' }], 'c')).toBeNull();
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
const counter = vi.hoisted(() => ({ end: vi.fn(), result: vi.fn(), byTab: vi.fn() }));
vi.mock('../api/counter', async orig => ({ ...await orig<typeof import('../api/counter')>(), endCounterSession: counter.end, resolveCounterEnd: counter.result, listCounterSessionsByTab: counter.byTab }));
// 解放の結果だけを差し替える口（既定は本物）: 「解放後に確かめ直す」が他の 2 つの穴を覆わないように、穴ごとに分けて試す（#1000 A 存活変異）
const release = vi.hoisted(() => ({ fn: null as null | ((ids: readonly string[], getTab: never) => Promise<boolean>) }));
vi.mock('./counterTabClose', async orig => {
  const real = await orig<typeof import('./counterTabClose')>();
  return { ...real, releaseCounterTabsForClose: (ids: readonly string[], getTab: never) => (release.fn ?? real.releaseCounterTabsForClose)(ids, getTab) };
});
import { beginCounterTabOperation, counterTabNeedsRelease, forgetClosedCounterTab, rememberCounterTabSession } from './counterTabClose';
import { checkSamePlateToday, closeTabAsSameLoad, samePlateBandOf, samePlateSlipDetail, samePlateToastLine } from './fieldSamePlate';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { translate } from '../i18n';
import type { SamePlateSlip, SlipTabState } from '../types';

const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('ja-JP', key, params);
const slip = (over: Partial<SamePlateSlip> = {}): SamePlateSlip => ({
  slipId: 11, slipNo: 101234, printedTime: '09:41', productName: '銅線', itemCount: 1, netWeight: 120.5, totalAmount: 12000, slipType: 'PURCHASE', ...over,
});
let tabId = '';
const tab = (): SlipTabState => useSlipTabStore.getState().tabs.find((x) => x.id === tabId)!;
const fieldErr = (code: string) => Object.assign(new Error(code), { response: { status: 409, data: { error: { code } } } });

beforeEach(() => {
  vi.clearAllMocks();
  release.fn = null;
  useSlipTabStore.getState().tabs.forEach((x) => forgetClosedCounterTab(x.id));
  counter.end.mockReset().mockResolvedValue(undefined);
  counter.result.mockReset().mockResolvedValue({ status: 'IN_PROGRESS', updatedAt: 'server-v2' });
  counter.byTab.mockReset().mockResolvedValue([]);
  sessionStorage.clear();
  useAuthStore.setState({ token: 't', operatorId: 7, role: 'OPERATOR' });
  useSlipTabStore.getState().closeAllTabs();
  tabId = useSlipTabStore.getState().openFieldWorkTab({ workId: 'w1', shiftId: 's1', plate: { number: '1234', region: null, class: null, kana: null } }).tabId;
  sessionStorage.setItem('field-viewer/1:7:LIVE:s1', JSON.stringify({ deviceKey: 'pc_key' }));
});

describe('samePlateBandOf（黄帯を出すか）', () => {
  it('🔴 同じ車番で今日の伝票が 1 枚あれば出す（一番新しい 1 枚が相手）', () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    expect(samePlateBandOf(tab())).toMatchObject({ count: 1, more: 0, latest: { slipNo: 101234 } });
  });

  it('まだ読んでいない・0 枚なら出さない', () => {
    expect(samePlateBandOf(tab())).toBeNull();
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [] } });
    expect(samePlateBandOf(tab())).toBeNull();
  });

  it('🔴 内場の手書きタブ（外場の来場でない）には出さない（大王 Q4）', () => {
    const manual = { ...tab(), fieldWork: undefined };
    expect(samePlateBandOf(manual)).toBeNull();
  });

  it('🔴 印刷したら消える・外場で削除になったら出さない', () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    expect(samePlateBandOf({ ...tab(), slipStatus: 'PRINTED', savedSlipId: 99 })).toBeNull();
    expect(samePlateBandOf({ ...tab(), fieldWork: { ...tab().fieldWork!, printedAt: 5 } })).toBeNull();
    expect(samePlateBandOf({ ...tab(), fieldWork: { ...tab().fieldWork!, discardedAt: 5 } })).toBeNull();
  });

  it('タブの車番が読んだときと違えば出さない（読み直すまで）', () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    expect(samePlateBandOf({ ...tab(), plateNo: '4321' })).toBeNull();
    expect(samePlateBandOf({ ...tab(), plateNo: ' 1234 ' })).not.toBeNull();
  });

  it('このタブ自身の伝票は数えない', () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip({ slipId: 50 }), slip()] } });
    expect(samePlateBandOf({ ...tab(), savedSlipId: 50 })).toMatchObject({ count: 1, latest: { slipId: 11 } });
    expect(samePlateBandOf({ ...tab(), savedSlipId: 11, slipStatus: 'SAVED' })).toMatchObject({ count: 1, latest: { slipId: 50 } });
  });

  it('🔴 3 枚以上は新しい 2 枚と「ほか N 件」', () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip({ slipId: 3, slipNo: 3 }), slip({ slipId: 2, slipNo: 2 }), slip({ slipId: 1, slipNo: 1 })] } });
    const band = samePlateBandOf(tab())!;
    expect(band.count).toBe(3);
    expect(band.shown.map((s) => s.slipNo)).toEqual([3, 2]);
    expect(band.more).toBe(1);
    expect(band.latest.slipNo).toBe(3);
  });
});

describe('文言', () => {
  it('品名・kg・¥ を並べる（品目が 2 つ以上なら「ほか」・無い値は飛ばす）', () => {
    expect(samePlateSlipDetail(slip(), t)).toBe('銅線 120.5kg・¥12,000');
    expect(samePlateSlipDetail(slip({ itemCount: 3 }), t)).toBe('銅線 ほか 120.5kg・¥12,000');
    expect(samePlateSlipDetail(slip({ productName: null, netWeight: null }), t)).toBe('¥12,000');
  });

  it('🔴 届いた札の 1 行: 1 枚なら番号と時刻、2 枚以上なら件数', () => {
    expect(samePlateToastLine(tab(), t)).toBeNull();
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    expect(samePlateToastLine(tab(), t)).toBe('⚠ 今日すでに No.101234 あり（09:41・銅線 120.5kg・¥12,000）');
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip({ slipId: 2, slipNo: 7 }), slip()] } });
    expect(samePlateToastLine(tab(), t)).toBe('⚠ 今日すでに 2 件あり（No.7 ほか）');
  });
});

describe('checkSamePlateToday（届いたとき 1 回読む）', () => {
  it('🔴 タブの車番で 1 回読み、札に持つ。同じ車番では読み直さない', async () => {
    const api = { printedToday: vi.fn().mockResolvedValue({ data: [slip()] }) };
    await checkSamePlateToday(tabId, api as never);
    expect(api.printedToday).toHaveBeenCalledWith('1234');
    expect(tab().fieldWork?.samePlate).toEqual({ plateNo: '1234', slips: [slip()] });
    await checkSamePlateToday(tabId, api as never);
    expect(api.printedToday).toHaveBeenCalledTimes(1);
  });

  it('車番が変わったら読み直す', async () => {
    const api = { printedToday: vi.fn().mockResolvedValue({ data: [] }) };
    await checkSamePlateToday(tabId, api as never);
    useSlipTabStore.getState().updateTabFields(tabId, { plateNo: '4321' });
    await checkSamePlateToday(tabId, api as never);
    expect(api.printedToday).toHaveBeenLastCalledWith('4321');
    expect(tab().fieldWork?.samePlate?.plateNo).toBe('4321');
  });

  it('読めなければ黙る（帯が出ないだけ）・外場でないタブや車番の無いタブは読まない', async () => {
    const api = { printedToday: vi.fn().mockRejectedValue(new Error('net')) };
    await expect(checkSamePlateToday(tabId, api as never)).resolves.toBeUndefined();
    expect(tab().fieldWork?.samePlate).toBeUndefined();
    useSlipTabStore.getState().updateTabFields(tabId, { plateNo: '' });
    await checkSamePlateToday(tabId, api as never);
    await checkSamePlateToday('no-such-tab', api as never);
    expect(api.printedToday).toHaveBeenCalledTimes(1);
  });

  it('読みかけの間に同じ車番で呼ばれても 2 本出さない', async () => {
    let resolve: (v: unknown) => void = () => {};
    const api = { printedToday: vi.fn().mockReturnValue(new Promise((r) => { resolve = r; })) };
    const a = checkSamePlateToday(tabId, api as never);
    const b = checkSamePlateToday(tabId, api as never);
    resolve({ data: [] });
    await Promise.all([a, b]);
    expect(api.printedToday).toHaveBeenCalledTimes(1);
  });
});

describe('closeTabAsSameLoad（同じ荷 → 閉じる）', () => {
  it('🔴 この PC の鍵で後端を呼び、閉じられたらタブを閉じる', async () => {
    const api = { closeSameLoad: vi.fn().mockResolvedValue({}) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('closed');
    expect(api.closeSameLoad).toHaveBeenCalledWith('pc_key', 'w1', 11);
    expect(useSlipTabStore.getState().tabs.some((x) => x.id === tabId)).toBe(false);
  });

  it('🔴 外場の作業がもう終わっていた（ALREADY_FINAL）・失敗はタブを残す', async () => {
    const api = { closeSameLoad: vi.fn().mockRejectedValueOnce(fieldErr('ALREADY_FINAL')).mockRejectedValueOnce(new Error('net')) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('final');
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('failed');
    expect(useSlipTabStore.getState().tabs.some((x) => x.id === tabId)).toBe(true);
  });

  it('🔴 iPad の受付が残るタブは、後端を呼ぶ前に受付を終えてから閉じる（#1000 Codex P1）', async () => {
    rememberCounterTabSession(tabId, { id: 'reception-1', deviceId: 'ipad-1', status: 'IN_PROGRESS' });
    const order: string[] = [];
    counter.end.mockImplementation(async () => { order.push('endReception'); });
    const api = { closeSameLoad: vi.fn(async () => { order.push('closeSameLoad'); return {}; }) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('closed');
    expect(order).toEqual(['endReception', 'closeSameLoad']);
    expect(useSlipTabStore.getState().tabs.some((x) => x.id === tabId)).toBe(false);
  });

  it('🔴 受付を終えられない・受付の操作中なら後端を呼ばない（外場の作業は final にならず、タブも受付も残る）', async () => {
    rememberCounterTabSession(tabId, { id: 'reception-1', deviceId: 'ipad-1', status: 'IN_PROGRESS' });
    counter.end.mockRejectedValueOnce(Object.assign(new Error('conflict'), { response: { status: 409 } }));
    const api = { closeSameLoad: vi.fn().mockResolvedValue({}) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('failed');
    expect(api.closeSameLoad).not.toHaveBeenCalled();
    expect(counterTabNeedsRelease(tabId)).toBe(true);
    forgetClosedCounterTab(tabId);
    const done = beginCounterTabOperation(tabId);
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('failed');
    expect(api.closeSameLoad).not.toHaveBeenCalled();
    done();
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('closed');
  });

  // 3 つとも、解放の後には「もう解放は要らない」状態にしてある —— 確かめ直しでは止まらず、それぞれの穴だけが後端を呼んでしまう形
  it.each([
    ['解放が false を返した', async () => { forgetClosedCounterTab(tabId); return false; }],
    ['解放が例外を投げた', async () => { forgetClosedCounterTab(tabId); throw new Error('counterRecovery.closeUnknown'); }],
  ])('🔴 %s → failed・後端は呼ばない', async (_label, impl) => {
    rememberCounterTabSession(tabId, { id: 'reception-1', deviceId: 'ipad-1', status: 'IN_PROGRESS' });
    release.fn = impl;
    const api = { closeSameLoad: vi.fn().mockResolvedValue({}) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('failed');
    expect(api.closeSameLoad).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().tabs.some((x) => x.id === tabId)).toBe(true);
  });

  it('🔴 解放が true を返してもまだ解放が要る（受付が残る）→ failed・後端は呼ばない', async () => {
    rememberCounterTabSession(tabId, { id: 'reception-1', deviceId: 'ipad-1', status: 'IN_PROGRESS' });
    release.fn = async () => true;
    const api = { closeSameLoad: vi.fn().mockResolvedValue({}) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('failed');
    expect(api.closeSameLoad).not.toHaveBeenCalled();
    expect(counterTabNeedsRelease(tabId)).toBe(true);
  });

  it('後端が閉じた後でタブを閉じられなかった（その間に受付が始まった）なら closed と言わない', async () => {
    let done = () => {};
    const api = { closeSameLoad: vi.fn(async () => { done = beginCounterTabOperation(tabId); return {}; }) };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('final');
    expect(useSlipTabStore.getState().tabs.some((x) => x.id === tabId)).toBe(true);
    done();
  });

  it('この PC が外場の班次へ登録していなければ noDevice（後端を呼ばない）', async () => {
    sessionStorage.clear();
    const api = { closeSameLoad: vi.fn() };
    expect(await closeTabAsSameLoad(tabId, 11, api as never)).toBe('noDevice');
    expect(api.closeSameLoad).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().tabs.some((x) => x.id === tabId)).toBe(true);
  });
});

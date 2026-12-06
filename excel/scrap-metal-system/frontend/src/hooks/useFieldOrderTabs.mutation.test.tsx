// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayJst, useFieldOrderTabs } from './useFieldOrderTabs';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { SHIFT, WORK, shiftsFixture, snapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { type FieldOrderTabsApi } from '../api/fieldSharedWork';
import type { Product } from '../types';
import { useFieldArrivalStore } from '../stores/useFieldArrivalStore';
import { loadParked, parkFieldWork } from '../utils/fieldParked';
import { resetFieldPcEdit, resetPcAccepted } from '../utils/fieldPcEdit';

// 変異検査（訂単線）で生き残った箇所を固める。土台は useFieldOrderTabs.test.tsx と同じ
// 書き戻し（①-b-2）の帳簿は別の試験（useFieldWriteBack.test）で見る。ここでは「PC が入力中の読取」を差し替えるだけ
const pcHolds = vi.hoisted(() => ({ ids: new Set<string>(), writeCtx: true }));
const chime = vi.hoisted(() => vi.fn());
vi.mock('../utils/arrivalChime', async (orig) => ({ ...await orig<typeof import('../utils/arrivalChime')>(), playArrivalChime: chime }));
const gomiApi = vi.hoisted(() => vi.fn());
vi.mock('../api/offSlipCharges', () => ({ offSlipChargeApi: { gomi: () => gomiApi() } }));
vi.mock('./useFieldWriteBack', () => ({ noteFieldWork: vi.fn(), pcHeldReadings: () => pcHolds.ids, hasFieldWorkContext: () => pcHolds.writeCtx }));

const PRODUCTS = [{ id: 7, name: '鉄くず', dustRate: 5, unitPrice: 30 }] as unknown as Product[];
const liveShifts = () => { const f = shiftsFixture(); return { ...f, items: f.items.map((s) => ({ ...s, mode: 'LIVE' as const })) }; };
const summary = (over = {}) => ({
  ...snapshotFixture().result.kernel.result.summary, workId: WORK, callDate: todayJst(), callNumber: 3,
  lifecycle: 'open', epoch: 1, seq: 5,
  plate: { number: '8', region: '相模', class: '300', kana: 'さ' }, ...over,
});
// 外場が「送信」済みか: complete（version>=2）が既定。まだ送っていない作業は weighing・version 1
const part = (status: 'weighing' | 'complete' = 'complete', version = 2) => ({
  fieldPart: { status, version, changedAtCursor: { epoch: 1, seq: 1 } }, sourceStates: [],
});
type Lease = { lineId: string; held: boolean; holderRef: string | null; expiresAtMs: number | null };
function snap(gross: string, seq: number, fieldState = part(), leases: Lease[] = [{ lineId: 'L1', held: false, holderRef: null, expiresAtMs: null }]) {
  return {
    workId: WORK, atCursor: { epoch: 1, seq }, fieldState,
    kernel: { result: { leases, leaseAsOfMs: 1_000_000 } },
    readingSources: [{ lineId: 'L1', readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: gross, deductionDecimal: '0' } }],
  };
}
const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});
let work = summary();
let snapshot = snap('7.0', 5);
const api = {
  shifts: vi.fn(async () => liveShifts()),
  context: vi.fn(),
  list: vi.fn(async () => ({ items: [work], nextToken: null })),
  snapshot: vi.fn(async () => snapshot),
  registerPcTab: vi.fn(),
} as unknown as FieldOrderTabsApi;
async function ticks(n = 4) {
  for (let i = 0; i < n; i++) await act(async () => { await vi.advanceTimersByTimeAsync(50); });
}
const fieldTabs = () => useSlipTabStore.getState().tabs.filter((t) => t.fieldWork);
function register() {
  sessionStorage.setItem(`field-viewer/1:7:LIVE:${SHIFT}`, JSON.stringify({ deviceKey: 'pc_key' }));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mem.clear();
  sessionStorage.clear();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  useAuthStore.setState({ token: 't', operatorId: 7, role: 'ADMIN' });
  useSlipTabStore.getState().closeAllTabs();
  useSlipTabStore.setState({ initialized: true });
  work = summary();
  snapshot = snap('7.0', 5);
  pcHolds.ids = new Set();
  pcHolds.writeCtx = true;
  resetFieldPcEdit();
  resetPcAccepted();
  vi.mocked(api.registerPcTab).mockReset().mockResolvedValue({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
const extra = (over = {}) => ({
  workId: WORK, lifecycle: 'open', atCursor: { epoch: 1, seq: 5 }, fieldStatus: 'complete',
  remark: null, returned: null, lastReturn: null, printed: null, deleted: null, ...over,
});
type LaunchApi = FieldOrderTabsApi & { extras: ReturnType<typeof vi.fn>; markPrinted: ReturnType<typeof vi.fn>; customerLabel?: ReturnType<typeof vi.fn> };
const launchApi = (over = {}) => ({
  ...api,
  extras: vi.fn(async () => [extra(over)]),
  markPrinted: vi.fn(async () => extra({ printed: { slipId: 42, slipNo: 1, printedAtMs: 9000 } })),
}) as unknown as LaunchApi;

describe('useFieldOrderTabs（変異検査の補強）', () => {
  beforeEach(() => { useFieldArrivalStore.setState({ deleted: [] }); });

  it('操作員（OPERATOR）でも外場の来場をタブへ映す（ADMIN だけにしない）', async () => {
    useAuthStore.setState({ token: 't', operatorId: 7, role: 'OPERATOR' });
    register();
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    expect(result.current.status).toBe('ok');
  });

  it('OPEN でない（CLOSED）班次は登録も一覧読みもしない', async () => {
    vi.mocked(api.shifts).mockResolvedValue({ ...liveShifts(), items: liveShifts().items.map((s) => ({ ...s, shiftState: 'CLOSED' as const })) } as never);
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(api.context).not.toHaveBeenCalled();
    expect(api.list).not.toHaveBeenCalled();
    expect(fieldTabs()).toHaveLength(0);
    vi.mocked(api.shifts).mockImplementation((async () => liveShifts()) as never);
  });

  it('登録が 401／403 で落ちたら、15 秒を待たずに次の周で班次を読み直す', async () => {
    register();
    vi.mocked(api.registerPcTab).mockRejectedValueOnce(httpError(401));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(vi.mocked(api.shifts).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('登録が通れば 15 秒の間は班次を読み直さない（上の試験の対照）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(api.shifts).toHaveBeenCalledTimes(1);
  });

  it('1 周で開くタブは 5 枚まで、残りは次の周で開く', async () => {
    register();
    const works = Array.from({ length: 7 }, (_, i) => summary({ workId: `${WORK.slice(0, -2)}${String(10 + i)}`, callNumber: 10 + i }));
    vi.mocked(api.list).mockResolvedValue({ items: works, nextToken: null } as never);
    vi.mocked(api.snapshot).mockImplementation((async (_d: string, _s: string, workId: string) => ({ ...snap('7.0', 5), workId })) as never);
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 100_000));
    await ticks(4);
    expect(fieldTabs()).toHaveLength(5);
    await act(async () => { await vi.advanceTimersByTimeAsync(100_050); });
    await ticks(4);
    expect(fieldTabs()).toHaveLength(7);
    vi.mocked(api.list).mockImplementation((async () => ({ items: [work], nextToken: null })) as never);
    vi.mocked(api.snapshot).mockImplementation(async () => snapshot as never);
  });

  it('後端の客の名が既に同じなら、本機で同じ名を打っても送らない', async () => {
    register();
    const a = launchApi({ customerLabel: '山田 太郎' });
    a.customerLabel = vi.fn(async () => extra({ customerLabel: '山田 太郎' }));
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabFields(id, { customerName: '山田 太郎' });
    await ticks(30);
    expect(a.customerLabel).not.toHaveBeenCalled();
  });

  it('付帯事実が読めず外場の口も無い後端で、一覧に出ない開いた札の登録が 409 なら「外場で削除」にする', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    first.unmount();
    expect(fieldTabs()).toHaveLength(1);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabItem(id, 0, { unitPrice: '31' });
    vi.mocked(api.list).mockResolvedValue({ items: [], nextToken: null } as never);
    vi.mocked(api.registerPcTab).mockReset().mockRejectedValue(httpError(409));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()[0].fieldWork?.discardedAt).toEqual(expect.any(Number));
    vi.mocked(api.list).mockImplementation((async () => ({ items: [work], nextToken: null })) as never);
  });

  it('既に名まで付いた「外場で削除」の札は、もう付帯事実を読みに行かない', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabItem(id, 0, { unitPrice: '31' });
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', deleted: { kind: 'FIELD', atMs: 7000, by: 'DT3-1' } })]);
    await ticks(30);
    expect(fieldTabs()[0].fieldWork).toMatchObject({ discardedAt: 7000, discardedBy: 'DT3-1' });
    const calls = a.extras.mock.calls.length;
    await ticks(30);
    expect(a.extras).toHaveBeenCalledTimes(calls);
  });

  it('別の班次で戻したまま閉じた札は、この班次の周では読まない', async () => {
    register();
    const a = launchApi();
    parkFieldWork({ workId: 'other-work', shiftId: 'other-shift', plateNo: '9', at: Date.now() });
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(30);
    const asked = a.extras.mock.calls.flatMap((c) => c[1] as string[]);
    expect(asked).not.toContain('other-work');
    expect(Object.keys(loadParked())).toEqual(['other-work']);
  });

  it('別の班次の札は、この班次の端末で印刷済みを伝えない', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().patchFieldWork(id, { shiftId: 'other-shift' });
    useSlipTabStore.getState().updateTabFields(id, { savedSlipId: 42 });
    useSlipTabStore.getState().setSlipStatus(id, 'PRINTED');
    await ticks(30);
    expect(a.markPrinted).not.toHaveBeenCalled();
  });

  it('印刷済みが外場へ伝わったら、戻しの印（returnedAt）を消す', async () => {
    register();
    const a = launchApi({ returned: { returnId: 'r1', returnedAtMs: 5000 } });
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    expect(fieldTabs()[0].fieldWork?.returnedAt).toBe(5000);
    a.extras.mockRejectedValue(new Error('500'));
    useSlipTabStore.getState().updateTabFields(id, { savedSlipId: 42 });
    useSlipTabStore.getState().setSlipStatus(id, 'PRINTED');
    await ticks(30);
    expect(a.markPrinted).toHaveBeenCalled();
    expect(fieldTabs()[0].fieldWork).toMatchObject({ printedAt: 9000, returnedAt: null });
  });

  it('既読の無い PC 発の札は、送った値を外場が置いた値として持つ（最初の読取で外場が直した総重量が入る）', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    first.unmount();
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().patchFieldWork(id, { origin: 'PC' });
    mem.clear();
    work = summary({ seq: 9 });
    snapshot = snap('12.50', 9);
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    const readings = JSON.parse([...mem.values()].find((v) => v.includes(WORK)) ?? '{}');
    expect(JSON.stringify(readings)).toContain('"r1"');
    expect(fieldTabs()[0].items[0].grossWeight).toBe('12.5');
  });

  it('登録を待っている間に閉じた（別班次の印の）札は、蘇らせない', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    first.unmount();
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().patchFieldWork(id, { shiftId: 'other-shift' });
    let release: () => void = () => {};
    vi.mocked(api.registerPcTab).mockReset().mockImplementation(() => new Promise((resolve) => {
      release = () => resolve({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true } as never);
    }));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(4);
    expect(api.registerPcTab).toHaveBeenCalled();
    useSlipTabStore.getState().closeTab(id);
    await act(async () => { release(); });
    await ticks(4);
    expect(fieldTabs()).toHaveLength(0);
  });
});

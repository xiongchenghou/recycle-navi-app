// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayJst, useFieldOrderTabs } from './useFieldOrderTabs';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { SHIFT, WORK, shiftsFixture, snapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { fieldSharedWorkApi, type FieldOrderTabsApi } from '../api/fieldSharedWork';
import client from '../api/client';
import { slipApi } from '../api/slips';
import { fieldSeenCursorOf } from '../utils/fieldOrderTabs';
import type { Product } from '../types';
import { fieldUnreachableMs, resetFieldReach } from '../utils/fieldReach';
import { noteFieldWork } from './useFieldWriteBack';
import { useFieldArrivalStore } from '../stores/useFieldArrivalStore';
import { loadParked, parkFieldWork } from '../utils/fieldParked';
import { isFieldDeleted } from '../utils/fieldLaunch';
import { notePcAccepted, notePcPlaced, pcAcceptedReading, placedRowOf, resetFieldPcEdit, resetPcAccepted } from '../utils/fieldPcEdit';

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

describe('useFieldOrderTabs', () => {
  it('🔴 未登録でも開単頁が自動で 1 回だけ登録し、そのまま来場をタブへ映す（手動登録は要らない）', async () => {
    (api.context as ReturnType<typeof vi.fn>).mockResolvedValue({ deviceKey: 'auto_key' });
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(api.context).toHaveBeenCalledTimes(1);
    expect(api.context).toHaveBeenCalledWith('7', expect.anything(), null, expect.anything());
    expect(JSON.parse(sessionStorage.getItem(`field-viewer/1:7:LIVE:${SHIFT}`)!)).toEqual({ deviceKey: 'auto_key' });
    expect(fieldTabs()).toHaveLength(1);
    expect(result.current.status).toBe('ok');
  });

  it('🔴 登録に失敗したら静かに 1 回で諦め（連打しない）、状態は error・retry で再試行できる', async () => {
    const ctx = api.context as ReturnType<typeof vi.fn>;
    ctx.mockRejectedValue(new Error('403'));
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(ctx).toHaveBeenCalledTimes(1);
    expect(api.list).not.toHaveBeenCalled();
    expect(result.current.status).toBe('error');
    expect(fieldTabs()).toHaveLength(0);
    ctx.mockResolvedValue({ deviceKey: 'k2' });
    await act(async () => { result.current.retry(); });
    await ticks(8);
    expect(ctx).toHaveBeenCalledTimes(2);
    expect(fieldTabs()).toHaveLength(1);
  });

  it('新しい来場で収購タブを 1 枚だけ開く（アクティブは切り替えず、車号・車牌・品目・重量を預填。単価は商品主档の単価・金額は PC と同じ計算で付く）', async () => {
    register();
    const before = useSlipTabStore.getState().activeTabId;
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    const tab = fieldTabs()[0];
    expect(useSlipTabStore.getState().activeTabId).toBe(before);
    expect(tab).toMatchObject({ plateNo: '8', pendingPlateRegion: '相模', pendingPlateClass: '300', pendingPlateKana: 'さ' });
    expect(tab.items[0]).toMatchObject({ productName: '鉄くず', grossWeight: '7', emptyWeight: '0', dustRate: '0', unitPrice: '30', amount: '210' });   // 7kg × 主档 ¥30（PC で選んだときと同じ）
    expect(tab.totalAmount).toBeGreaterThan(0);          // 合計も追随する
    expect(tab.fieldWork).toMatchObject({ workId: WORK, callNumber: 3 });
  });

  it('🔴 来場でタブを開いたら、その車番で今日の印刷済み伝票を 1 回だけ読む（黄帯・大王 10-20）', async () => {
    register();
    const printed = vi.spyOn(slipApi, 'printedToday').mockResolvedValue({ data: [] } as never);
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(printed).toHaveBeenCalledTimes(1);
    expect(printed).toHaveBeenCalledWith('8');
    expect(fieldTabs()[0].fieldWork?.samePlate).toEqual({ plateNo: '8', slips: [] });
    await ticks(8);
    expect(printed).toHaveBeenCalledTimes(1);   // 輪詢しない
    printed.mockRestore();
  });

  it('🔴 来場でタブを開いたら・外場が車牌を直したら、その車牌が系統に在るかを読む／操作員が直した車牌は読まない（「外場新建」橙標・大王 11-08）', async () => {
    register();
    const known = vi.spyOn(slipApi, 'fieldPlateKnown').mockResolvedValue({ data: { known: false } } as never);
    vi.spyOn(slipApi, 'printedToday').mockResolvedValue({ data: [] } as never);
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(known).toHaveBeenCalledTimes(1);
    expect(known).toHaveBeenCalledWith({ number: '8', region: '相模', class: '300', kana: 'さ' });
    expect(fieldTabs()[0].fieldWork?.newPlate).toEqual({ number: '8', region: '相模', class: '300', kana: 'さ', isNew: true });
    // 外場が車牌を直した → 新しい車牌で読み直す
    known.mockResolvedValue({ data: { known: true } } as never);
    work = summary({ seq: 6, plate: { number: '8', region: '湘南', class: '300', kana: 'さ' } });
    await ticks(8);
    expect(known).toHaveBeenCalledTimes(2);
    expect(fieldTabs()[0].fieldWork?.newPlate).toMatchObject({ region: '湘南', isNew: false });
    // 操作員が打った車牌は読まない（打った車牌を「外場新建」と取り違えない）
    useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { pendingPlateKana: 'す' });
    await ticks(8);
    expect(known).toHaveBeenCalledTimes(2);
    // 🔴 操作員が手を入れた後に外場がまた直した＝食い違い（外場の車牌は入らない）。このときも読まない
    work = summary({ seq: 7, plate: { number: '8', region: '横浜', class: '300', kana: 'さ' } });
    await ticks(8);
    expect(fieldTabs()[0].pendingPlateRegion).toBe('湘南');   // 前提: 外場の車牌は入っていない
    expect(fieldTabs()[0].fieldWork?.conflicts ?? 0).toBeGreaterThan(0);
    expect(known).toHaveBeenCalledTimes(2);
    known.mockRestore();
  });

  it('five original inputs survive import, polling corrections and seen refresh without a master rate', async () => {
    register();
    const five = (seq: number, tare: string, rate: string) => ({
      ...snap('85.2', seq), readingSources: [{ lineId: 'L1', readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: {
        productId: '7', grossDecimal: '85.2', deductionDecimal: '3.2', measurementVersion: 2, tareDecimal: tare, dustRateDecimal: rate,
      } }],
    });
    snapshot = five(5, '5.2', '5');
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()[0].items[0]).toMatchObject({ grossWeight: '85.2', emptyWeight: '5.2', dustRate: '5', weightDeduction: '3.2' });
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabItem(id, 0, { dustRate: '9' });
    first.unmount();
    work = summary({ seq: 9 });
    snapshot = five(9, '6.2', '6');
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].items[0]).toMatchObject({ grossWeight: '85.2', emptyWeight: '6.2', dustRate: '9', weightDeduction: '3.2' });
    expect(fieldTabs()[0].fieldWork?.conflicts).toBe(1);
  });

  it('🔴 同じ来場は何度ポーリングしても 1 枚のまま、同じ読取の再送は同じ行を更新する（flashAt が付く）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    work = summary({ seq: 9 });
    snapshot = snap('12.50', 9);
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    const tab = fieldTabs()[0];
    expect(tab.items.filter((i) => i.productName).length).toBe(1);
    expect(tab.items[0].grossWeight).toBe('12.5');
    expect(tab.fieldWork?.flashAt).toBeTypeOf('number');
  });

  it('🔴 外場が直した欄だけを「外場が変更」で光らせる —— タブを開いた最初の取り込みは光らせない（D 草稿 v5 ⑧）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()[0].fieldWork?.changedCells).toBeUndefined();
    work = summary({ seq: 9 });
    snapshot = snap('12.50', 9);
    await ticks(8);
    expect(Object.keys(fieldTabs()[0].fieldWork?.changedCells?.['field:r1'] ?? {})).toEqual(['grossWeight']);
  });

  it('🔴 外場の端末が租約を持つ行は「入力中」、PC の租約・解放後は入力中にしない（期限は端末の時計へ直す）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()[0].fieldWork?.busy).toBeUndefined();
    work = summary({ seq: 6 });
    // 外場が量っている途中（送信前・読取は記録前）。送信済み・記録済みの行の租約は入力中にしない（本番 10-25・445 赤釜・fieldLineSettled）
    snapshot = { ...snap('7.0', 6, part('weighing', 1), [{ lineId: 'L1', held: true, holderRef: '現場', expiresAtMs: 1_060_000 }]),
      readingSources: [{ lineId: 'L1', readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: null }] } as unknown as typeof snapshot;
    const before = Date.now();
    await ticks(8);
    const busy = fieldTabs()[0].fieldWork?.busy;
    expect(busy).toHaveLength(1);
    expect(busy![0]).toMatchObject({ lineId: 'L1', readingIds: ['r1'] });
    expect(busy![0].until - before).toBeGreaterThanOrEqual(59_000);   // 残り 60 秒（後端の時計の差は持ち込まない）
    expect(busy![0].until - before).toBeLessThanOrEqual(61_000);
    work = summary({ seq: 7 });
    snapshot = snap('7.0', 7, part(), [{ lineId: 'L1', held: true, holderRef: 'PC', expiresAtMs: 1_060_000 }]);
    await ticks(8);
    expect(fieldTabs()[0].fieldWork?.busy).toBeUndefined();
  });

  it('🔴 この PC が入力中（租約を持つ）の行は、外場の答え（自分の書き込みの戻り）で書き換えない。帳簿には毎回渡す', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('7');
    expect(noteFieldWork).toHaveBeenCalledWith(WORK, 'pc_key', expect.stringMatching(/^viewer_/), snapshot);
    // PC が 12.5 と送った後も打ち続けて 12.9 にした。外場から 12.5 の戻りが届いても 12.9 のまま・光らせない
    pcHolds.ids = new Set(['r1']);
    act(() => { useSlipTabStore.getState().updateTabItem(fieldTabs()[0].id, 0, { grossWeight: '12.9' }); });
    work = summary({ seq: 9 });
    snapshot = snap('12.50', 9);
    await ticks(8);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('12.9');
    expect(fieldTabs()[0].fieldWork?.changedCells?.['field:r1']).toBeUndefined();
    expect(fieldTabs()[0].fieldWork?.conflicts ?? 0).toBe(0);   // 自分の戻りを「食い違い」に数えない
    // 12.9 も届いて PC が行を離れた後は、外場の次の変更（13）をいつもどおり映す
    act(() => { useSlipTabStore.getState().updateTabItem(fieldTabs()[0].id, 0, { grossWeight: '12.9' }); });
    work = summary({ seq: 10 });
    snapshot = snap('12.9', 10);
    await ticks(8);
    pcHolds.ids = new Set();
    work = summary({ seq: 11 });
    snapshot = snap('13', 11);
    await ticks(8);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('13');
  });

  it('🔴 この PC が入力中の行でも、手を入れていない格は外場の直しへ揃える（打っている総重量は守る・食い違いに数えない・Codex #1479 P1）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    pcHolds.ids = new Set(['r1']);
    act(() => { useSlipTabStore.getState().updateTabItem(fieldTabs()[0].id, 0, { grossWeight: '12.9' }); });
    // 借りが無いので外場は同じ行の重量引を 4 に直せる（総重量は前のまま 7）
    work = summary({ seq: 9 });
    snapshot = { ...snap('7', 9), readingSources: [{ lineId: 'L1', readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: '7', deductionDecimal: '4' } }] };
    await ticks(8);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('12.9');
    expect(fieldTabs()[0].items[0].weightDeduction).toBe('4');
    expect(fieldTabs()[0].fieldWork?.conflicts ?? 0).toBe(0);
  });

  it('🔴 この PC が入力中の行で外場が<b>同じ格</b>（総重量）を直しても、打っている総重量は消さない・食い違いに数えない（後から書く PC が勝つ・A 査読 #1479 P13c）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    pcHolds.ids = new Set(['r1']);
    act(() => { useSlipTabStore.getState().updateTabItem(fieldTabs()[0].id, 0, { grossWeight: '12.9' }); });
    work = summary({ seq: 9 });
    snapshot = snap('13.5', 9);
    await ticks(8);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('12.9');
    expect(fieldTabs()[0].fieldWork?.conflicts ?? 0).toBe(0);
  });

  it('🔴 操作員が手直しした総重量は、外場の再送で上書きしない', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '99' });
    work = summary({ seq: 9 });
    snapshot = snap('12.5', 9);
    await ticks(8);
    const tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items[0].grossWeight).toBe('99');
    expect(tab.fieldWork?.conflicts).toBe(1);
  });

  it('🔴 PC で足して外場へ送った行が外場に現れても食い違いに数えず、その後の外場の直しは映す（大王 10-30）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const id = fieldTabs()[0].id;
    const row = () => useSlipTabStore.getState().tabs.find((t) => t.id === id)!.items[1];
    // useFieldPcEdit が送る前にすること: 鍵を付け（重量は外場の形へ）、送った値を覚える
    useSlipTabStore.getState().updateTabItem(id, 1, { productId: 7, productName: '鉄くず', grossWeight: '300.0' });
    const placed = placedRowOf(row(), 'pc-a');
    useSlipTabStore.getState().rekeyFieldRows(id, [{ index: 1, from: row().clientItemKey, item: placed.item }]);
    notePcPlaced(WORK, 'pc-a', placed.value);
    const withPc = (gross: string, seq: number) => {
      const s = snap('7.0', seq);
      return { ...s, readingSources: [...s.readingSources, { lineId: 'L2', readingId: 'pc-a', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: gross, deductionDecimal: '0' } }] };
    };
    work = summary({ seq: 9 });
    snapshot = withPc('300', 9);
    await ticks(8);
    let tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items.filter((it) => it.clientItemKey === 'field:pc-a')).toHaveLength(1);
    expect(tab.fieldWork?.conflicts ?? 0).toBe(0);
    expect(tab.fieldWork?.changedCells?.['field:pc-a']).toBeUndefined();
    work = summary({ seq: 10 });
    snapshot = withPc('350', 10);
    await ticks(8);
    tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items[1].grossWeight).toBe('350');
    expect(tab.fieldWork?.conflicts ?? 0).toBe(0);
  });

  it('🔴 PC で足した行を、PC が読み返す前に外場が直しても、手を入れていない行として外場の値を映す', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const id = fieldTabs()[0].id;
    const row = () => useSlipTabStore.getState().tabs.find((t) => t.id === id)!.items[1];
    useSlipTabStore.getState().updateTabItem(id, 1, { productId: 7, productName: '鉄くず', grossWeight: '300' });
    const placed = placedRowOf(row(), 'pc-b');
    useSlipTabStore.getState().rekeyFieldRows(id, [{ index: 1, from: row().clientItemKey, item: placed.item }]);
    notePcPlaced(WORK, 'pc-b', placed.value);
    const s = snap('7.0', 9);
    work = summary({ seq: 9 });
    snapshot = { ...s, readingSources: [...s.readingSources, { lineId: 'L2', readingId: 'pc-b', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: '320', deductionDecimal: '0' } }] };
    await ticks(8);
    const tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items[1].grossWeight).toBe('320');
    expect(tab.fieldWork?.conflicts ?? 0).toBe(0);
  });

  it('🔴 PC が直して外場が受け付けた後、PC が読み返す前に外場が同じ格を直したら、外場の値が入って光る（後に直した方が勝つ・大王 11-08 卡答）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const id = fieldTabs()[0].id;
    // PC が総重量を 150.0 に直し、外場が受け付けた（行 L1 の版 6）。PC はまだその snapshot を読んでいない
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '150.0' });
    notePcAccepted(WORK, 'r1', 1, 6, { itemId: '7', weight: '150.0', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    const withVersion = (gross: string, seq: number, version: number) => {
      const x = snap(gross, seq);
      return { ...x, kernel: { result: { ...x.kernel.result, state: { workId: WORK, epoch: 1, seq, lifecycle: 'open', lines: { L1: { lineId: 'L1', version, fence: 1, readings: {} } }, deletedLineIds: [], deletedReadingIds: [] } } } };
    };
    // 外場の版がまだ PC の直しより古い snapshot は取り込まない（古い値で PC の直しを戻さない）
    work = summary({ seq: 8 });
    snapshot = withVersion('7.0', 8, 5);
    await ticks(8);
    let tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items[0].grossWeight).toBe('150.0');
    // 外場が後から 200 に直した
    work = summary({ seq: 9 });
    snapshot = withVersion('200', 9, 7);
    await ticks(8);
    tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items[0].grossWeight).toBe('200');
    expect(tab.fieldWork?.conflicts ?? 0).toBe(0);
    expect(Object.keys(tab.fieldWork?.changedCells?.['field:r1'] ?? {})).toContain('grossWeight');
    expect(pcAcceptedReading(WORK, 'r1')).toBeUndefined();   // 使い終わった記録は捨てる
  });

  it('🔴 PC の総重量 140 を送り直しで外場の重量引 5 と重ねて受け付けたら、次の取り込みで PC の重量引も 5 になり光る（Codex #1569 P1）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const id = fieldTabs()[0].id;
    // PC の行: 総重量 140・重量引 0。外場が同時に重量引を 5 にしていたので、送り直しは 140・5 で受け付けられた（行 L1 の版 9）
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '140' });
    notePcAccepted(WORK, 'r1', 1, 9, { itemId: '7', weight: '140', deductionWeight: '5', tareWeight: '0', dustRate: '0' },
      { itemId: '7', weight: '140', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    const x = snap('140', 9);
    work = summary({ seq: 9 });
    const next = {
      ...x,
      readingSources: [{ lineId: 'L1', readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: '140', deductionDecimal: '5' } }],
      kernel: { result: { ...x.kernel.result, state: { workId: WORK, epoch: 1, seq: 9, lifecycle: 'open', lines: { L1: { lineId: 'L1', version: 9, fence: 1, readings: {} } }, deletedLineIds: [], deletedReadingIds: [] } } },
    };
    snapshot = next;
    await ticks(8);
    const tab = useSlipTabStore.getState().tabs.find((t) => t.id === id)!;
    expect(tab.items[0].grossWeight).toBe('140');
    expect(tab.items[0].weightDeduction).toBe('5');   // 0 のまま残すと正味を間違えて印刷する
    expect(tab.fieldWork?.conflicts ?? 0).toBe(0);
    expect(Object.keys(tab.fieldWork?.changedCells?.['field:r1'] ?? {})).toContain('weightDeduction');
  });

  it('🔴 刷新（フックの作り直し）でも、閉じたタブは蘇らず、開いたタブは増えない', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    first.unmount();
    const id = fieldTabs()[0].id;
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);
    useSlipTabStore.getState().closeTab(id);
    await ticks(6);
    expect(fieldTabs()).toHaveLength(0);
  });

  it('古い日・確定済みの来場は開かない', async () => {
    register();
    work = summary({ callDate: '2020-01-01' });
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(0);
    cleanup();
    mem.clear();
    work = summary({ lifecycle: 'final' });
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(0);
  });

  it('🔴 テスト班次（TEST）の来場は映さない: 登録（context）も一覧読みもせず、タブも開かない（大王 Q-20261008-03）', async () => {
    (api.shifts as ReturnType<typeof vi.fn>).mockResolvedValueOnce(shiftsFixture());   // 既定の fixture は mode: 'TEST'
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(api.context).not.toHaveBeenCalled();
    expect(api.list).not.toHaveBeenCalled();
    expect(fieldTabs()).toHaveLength(0);
    expect(result.current.status).toBe('off');
  });
});

describe('trusted PC tab registration ordering and recovery', () => {
  it('waits for registration before opening a submitted work (the tab is opened only after the trusted ACK)', async () => {
    register();
    let finish!: () => void;
    vi.mocked(api.registerPcTab).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true });
    }));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    expect(api.registerPcTab).toHaveBeenCalledWith('pc_key', expect.any(String), WORK, expect.any(AbortSignal));
    expect(fieldTabs()).toHaveLength(0);
    expect(api.snapshot).toHaveBeenCalledTimes(1);   // 送信済みかの確認 1 回だけ（登記の ACK 前に標签は出ない）
    await act(async () => finish());
    await ticks();
    expect(fieldTabs()).toHaveLength(1);
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);
  });
  // 🔴 営業を止めない（大王 10-10 最高指示）: 登録できなくても標签は開く。取り直しは時間を置いて自動で行う
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
  it('fails open: a registration failure still opens the tab, and the registration is retried later by itself', async () => {
    register();
    vi.mocked(api.registerPcTab).mockRejectedValueOnce(httpError(500));
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);                         // 標签は開く
    expect(result.current.status).toBe('ok');                    // 画面は「接続エラー」にしない
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);          // 待ち時間のあいだは叩き続けない
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    expect(api.registerPcTab).toHaveBeenCalledTimes(2);          // 15 秒後に自動で取り直す
    expect(fieldTabs()).toHaveLength(1);
  });
  it('fails open when the registration endpoint is not deployed yet (404): opens the tab and waits longer before retrying', async () => {
    register();
    vi.mocked(api.registerPcTab).mockRejectedValue(httpError(404));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);          // 未配布の後端を 3 秒ごとに叩かない
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(api.registerPcTab).toHaveBeenCalledTimes(2);          // 60 秒後に取り直す（配布されていれば登録できる）
  });
  it('409 (the field already deleted the visit): never opens a new tab for it', async () => {
    register();
    vi.mocked(api.registerPcTab).mockRejectedValue(httpError(409));
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(0);
    expect(api.snapshot).toHaveBeenCalledTimes(1);   // 送信済みかの確認だけ
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);          // 削除済みは繰り返し叩かない
    expect(result.current.status).toBe('ok');
  });
  it('409 on a tab that is already open: the tab and its typed input stay, only the badge changes', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    first.unmount();
    const tab = fieldTabs()[0];
    useSlipTabStore.getState().updateTabItem(tab.id, 0, { grossWeight: '99', unitPrice: '30' });
    vi.mocked(api.registerPcTab).mockReset().mockRejectedValue(httpError(409));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    const after = fieldTabs();
    expect(after).toHaveLength(1);
    expect(after[0].fieldWork?.discardedAt).toBeTypeOf('number');
    expect(after[0].items[0]).toMatchObject({ grossWeight: '99', unitPrice: '30' });   // 入力は消えない
  });
  it('registers a restored tab at unchanged seq and preserves manual input through failure and retry', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    first.unmount();
    const tab = fieldTabs()[0];
    useSlipTabStore.getState().updateTabItem(tab.id, 0, { grossWeight: '99', dustRate: '9' });
    vi.mocked(api.registerPcTab).mockClear().mockRejectedValueOnce(httpError(500));
    vi.mocked(api.snapshot).mockClear();
    const restored = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);
    expect(api.snapshot).not.toHaveBeenCalled();
    expect(restored.result.current.status).toBe('ok');          // 登録に失敗しても接続エラーにしない（営業を止めない）
    expect(fieldTabs()[0].items[0]).toMatchObject({ grossWeight: '99', dustRate: '9' });
    await act(async () => restored.result.current.retry());
    await ticks();
    expect(api.registerPcTab).toHaveBeenCalledTimes(2);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].items[0]).toMatchObject({ grossWeight: '99', dustRate: '9' });
    expect(api.snapshot).not.toHaveBeenCalled();
  });
  it('🔴 再読込で書き戻しの帳簿が空なら、位置が同じでも snapshot を 1 回読んで帳簿を作る（手直しは残す・#917 査読）', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    first.unmount();
    const tab = fieldTabs()[0];
    useSlipTabStore.getState().updateTabItem(tab.id, 0, { grossWeight: '99' });
    vi.mocked(api.snapshot).mockClear();
    vi.mocked(noteFieldWork).mockClear();
    pcHolds.writeCtx = false;   // 再読込: タブと seen は localStorage から戻るが、書き戻しの帳簿（モジュールの中）は空
    const restored = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    expect(api.snapshot).toHaveBeenCalled();
    expect(noteFieldWork).toHaveBeenCalledWith(WORK, 'pc_key', expect.stringMatching(/^viewer_/), snapshot);
    expect(fieldTabs()[0].items[0]).toMatchObject({ grossWeight: '99' });   // 同じ位置の読み直しで手直しを戻さない
    // 帳簿ができた後は、位置が同じ限り読み直さない
    pcHolds.writeCtx = true;
    vi.mocked(api.snapshot).mockClear();
    await ticks();
    expect(api.snapshot).not.toHaveBeenCalled();
    restored.unmount();
  });
  it('registers an existing tab even when it is absent from the current list pages', async () => {
    register();
    useSlipTabStore.getState().openFieldWorkTab({ workId: WORK, shiftId: SHIFT, callNumber: 3, plate: work.plate });
    vi.mocked(api.list).mockResolvedValueOnce({ items: [], nextToken: null });
    const hook = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 10000));
    await ticks();
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);
    expect(fieldTabs()).toHaveLength(1);
    hook.unmount();
  });
  it('does not resurrect an untracked restored tab closed during registration', async () => {
    register();
    const restored = useSlipTabStore.getState().openFieldWorkTab({ workId: WORK, shiftId: SHIFT, callNumber: 3, plate: work.plate });
    let finish!: () => void;
    vi.mocked(api.registerPcTab).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true });
    }));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    useSlipTabStore.getState().closeTab(restored.tabId);
    await act(async () => finish());
    await ticks();
    expect(fieldTabs()).toHaveLength(0);
    expect(api.snapshot).not.toHaveBeenCalled();
  });
  it('does not open a tab after unmount while registration is pending', async () => {
    register();
    let finish!: () => void;
    vi.mocked(api.registerPcTab).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true });
    }));
    const hook = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    hook.unmount();
    await act(async () => finish());
    expect(fieldTabs()).toHaveLength(0);
  });
  it('does not register or open a final work', async () => {
    register();
    work = summary({ lifecycle: 'final' });
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks();
    expect(api.registerPcTab).not.toHaveBeenCalled();
    expect(fieldTabs()).toHaveLength(0);
  });
});

it('PC auto tabs use the paired STAFF list profile before trusted registration', async () => {
  register();
  const originalAdapter = client.defaults.adapter;
  client.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    if (body.wireVersion !== 'field-pc-tab-list/1') throw new Error('400 UNSUPPORTED_PROTOCOL');
    expect(body).toEqual({ wireVersion: 'field-pc-tab-list/1', deviceKey: 'pc_key',
      clientSessionKey: expect.any(String), afterToken: null, limit: 100 });
    return { data: JSON.stringify({ wireVersion: 'sw-wire/1', kind: 'list', result: { items: [work], nextToken: null } }),
      status: 200, statusText: 'OK', headers: {}, config };
  };
  try {
    const pairedApi = { ...api, list: fieldSharedWorkApi.list };
    renderHook(() => useFieldOrderTabs(PRODUCTS, pairedApi, 10000));
    await ticks();
    expect(fieldTabs()).toHaveLength(1);
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);
  } finally {
    client.defaults.adapter = originalAdapter;
  }
});

describe('保存中に外場が直した読取（A #980）', () => {
  it('🔴 保存中で見送った読取は seen（PC が取り込んだ位置）を進めず、保存が終わった次の周で取り込む', async () => {
    register();
    const hook = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const tabId = fieldTabs()[0].id;
    const before = fieldSeenCursorOf(WORK);
    expect(before).not.toBeNull();
    useSlipTabStore.getState().markTabSaving(tabId, true);
    work = summary({ seq: 9 });
    snapshot = snap('12.50', 9);
    await ticks(8);
    expect(fieldTabs()[0].items[0].grossWeight).not.toBe('12.5');   // 保存中は当てない
    expect(fieldSeenCursorOf(WORK)).toEqual(before);   // 取り込んでいない直しの位置へは進めない（強制印刷で外場へ渡る位置）
    useSlipTabStore.getState().markTabSaving(tabId, false);
    await ticks(8);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('12.5');   // 取りこぼさない
    expect(fieldSeenCursorOf(WORK)?.seq).toBe(9);
    hook.unmount();
  });
});

describe('補改車牌: 外場が車牌を直したとき、開いているタブへ同期する（操作員が触っていなければ）', () => {
  const AMENDED = { number: '1234', region: '横浜', class: '500', kana: 'あ' };
  const tabPlate = () => { const t = fieldTabs()[0]; return { number: t.plateNo, region: t.pendingPlateRegion, class: t.pendingPlateClass, kana: t.pendingPlateKana }; };

  it('操作員が車牌に触っていないタブは、新しい車牌になり、札が光る', async () => {
    register();
    const hook = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(tabPlate()).toEqual({ number: '8', region: '相模', class: '300', kana: 'さ' });
    work = summary({ seq: 6, plate: AMENDED });
    await ticks(6);
    expect(tabPlate()).toEqual(AMENDED);
    expect(fieldTabs()[0].fieldWork?.flashAt).toBeTypeOf('number');
    hook.unmount();
  });

  it('操作員が車牌を触っていたら上書きしない（食い違いに数える）', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    useSlipTabStore.getState().updateTabField(fieldTabs()[0].id, 'plateNo', '9999');
    work = summary({ seq: 6, plate: AMENDED });
    await ticks(6);
    expect(fieldTabs()[0].plateNo).toBe('9999');
    expect(fieldTabs()[0].fieldWork?.conflicts).toBe(1);
  });

  it('🔴 車番が変わったとき：客を選んだタブは客そのまま＋橙の一行、操作員が触ったタブは PC の車番そのまま＋橙の一行（大王 11-01 ①）', async () => {
    useFieldArrivalStore.setState({ plateNotices: [] });
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabFields(id, { customerId: 77 });
    work = summary({ seq: 6, plate: { ...AMENDED, number: '58' } });
    await ticks(6);
    expect(fieldTabs()[0].plateNo).toBe('58');
    expect(fieldTabs()[0].customerId).toBe(77);
    expect(useFieldArrivalStore.getState().plateNotices).toEqual([{ workId: WORK, from: '8', to: '58', kind: 'customerKept' }]);
    useSlipTabStore.getState().updateTabField(id, 'plateNo', '9999');
    work = summary({ seq: 7, plate: { ...AMENDED, number: '59' } });
    await ticks(6);
    expect(fieldTabs()[0].plateNo).toBe('9999');
    expect(useFieldArrivalStore.getState().plateNotices).toEqual([{ workId: WORK, from: '58', to: '59', kind: 'pcKept' }]);
  });

  describe('操作員の手直しが外場へ届いた後（useFieldPcEdit の 1.5 秒の後）も覚えている（裁定 176）', () => {
    const start = async () => {
      useFieldArrivalStore.setState({ plateNotices: [] });
      register();
      renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
      await ticks(6);
      work = summary({ seq: 6, plate: AMENDED });   // 車両詳細まで揃えてから始める
      await ticks(6);
      return fieldTabs()[0].id;
    };
    /** 操作員が車番を直し、書き戻しが共有の作業へ届いて周回で戻ってくるまで */
    const handEditAndEcho = async (id: string, number: string) => {
      useSlipTabStore.getState().updateTabField(id, 'plateNo', number);
      work = summary({ seq: 7, plate: { ...AMENDED, number } });
      await ticks(6);
      expect(useFieldArrivalStore.getState().plateNotices).toEqual([]);   // 自分の書き戻しの戻りでは何も言わない
    };

    it('🔴 客なし：外場が後から直しても PC の車番はそのまま＋橙の一行（1b A）', async () => {
      const id = await start();
      await handEditAndEcho(id, '63');
      work = summary({ seq: 8, plate: { ...AMENDED, number: '65' } });
      await ticks(6);
      expect(fieldTabs()[0].plateNo).toBe('63');
      expect(fieldTabs()[0].fieldWork?.conflicts).toBe(1);
      expect(useFieldArrivalStore.getState().plateNotices).toEqual([{ workId: WORK, from: '63', to: '65', kind: 'pcKept' }]);
    });

    it('🔴 客あり：「お客様はそのまま」で車番を替えず、PC の車番はそのまま（1b C）', async () => {
      const id = await start();
      useSlipTabStore.getState().updateTabFields(id, { customerId: 77 });
      await handEditAndEcho(id, '59');
      work = summary({ seq: 8, plate: { ...AMENDED, number: '60' } });
      await ticks(6);
      expect(fieldTabs()[0].plateNo).toBe('59');
      expect(useFieldArrivalStore.getState().plateNotices).toEqual([{ workId: WORK, from: '59', to: '60', kind: 'pcKept' }]);
    });

    it('🔴 手を入れたのが車番だけなら、外場が足した地名は入る（車番が同じ間は一行を出さない）', async () => {
      const id = await start();
      await handEditAndEcho(id, '63');
      work = summary({ seq: 8, plate: { ...AMENDED, number: '63', region: '品川' } });
      await ticks(6);
      expect(fieldTabs()[0].plateNo).toBe('63');
      expect(fieldTabs()[0].pendingPlateRegion).toBe('品川');
      expect(fieldTabs()[0].fieldWork?.conflicts ?? 0).toBe(0);
      expect(useFieldArrivalStore.getState().plateNotices).toEqual([]);
    });

    it('🔴 手を入れていない周は従来どおり外場の車番を追う', async () => {
      await start();
      work = summary({ seq: 7, plate: { ...AMENDED, number: '58' } });
      await ticks(6);
      work = summary({ seq: 8, plate: { ...AMENDED, number: '59' } });
      await ticks(6);
      expect(fieldTabs()[0].plateNo).toBe('59');
      expect(useFieldArrivalStore.getState().plateNotices).toEqual([]);
    });
  });

  it('客を選んでいないタブ・地名だけの補改では橙の一行を出さない', async () => {
    useFieldArrivalStore.setState({ plateNotices: [] });
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    work = summary({ seq: 6, plate: { ...AMENDED, number: '58' } });
    await ticks(6);
    work = summary({ seq: 7, plate: { ...AMENDED, number: '58', region: '品川' } });
    await ticks(6);
    expect(fieldTabs()[0].plateNo).toBe('58');
    expect(useFieldArrivalStore.getState().plateNotices).toEqual([]);
  });

  it('同じ補改を何度も読んでも食い違いを増やさず、車牌が変わらない作業は何も起きない', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    work = summary({ seq: 6, plate: AMENDED });
    await ticks(10);
    expect(tabPlate()).toEqual(AMENDED);
    expect(fieldTabs()[0].fieldWork?.conflicts ?? 0).toBe(0);
  });

  it('前に同期した車牌が記録に無い旧い seen は、今の車牌を基準にするだけで、さかのぼって上書きしない', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    first.unmount();
    const stored = JSON.parse(mem.get([...mem.keys()].find((k) => k.includes('seen')) ?? '') ?? '{}');
    for (const k of Object.keys(stored)) delete stored[k].plate;
    mem.set([...mem.keys()].find((k) => k.includes('seen'))!, JSON.stringify(stored));
    useSlipTabStore.getState().updateTabField(fieldTabs()[0].id, 'plateNo', '9999');   // 操作員の手直し
    work = summary({ seq: 6, plate: AMENDED });
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()[0].plateNo).toBe('9999');
  });
  it('🔴 保存中で見送った補改は、seen を進めず、保存が終わった次の周で適用される', async () => {
    register();
    const hook = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    const tabId = fieldTabs()[0].id;
    useSlipTabStore.getState().markTabSaving(tabId, true);
    work = summary({ seq: 6, plate: AMENDED });
    await ticks(6);
    expect(tabPlate()).toEqual({ number: '8', region: '相模', class: '300', kana: 'さ' });   // 保存中は触らない
    useSlipTabStore.getState().markTabSaving(tabId, false);
    await ticks(6);
    expect(tabPlate()).toEqual(AMENDED);   // 取りこぼさない
    hook.unmount();
  });
});

describe('外場が「送信」するまでは PC に標签を出さない（大王 10-12 DT3「送信しなければまだ外場・内場には出ない」）', () => {
  it('weighing・一度も送っていない作業は標签を開かず、登記も呼ばない', async () => {
    register();
    snapshot = snap('7.0', 5, part('weighing', 1));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(0);
    expect(api.registerPcTab).not.toHaveBeenCalled();
  });

  it('同じ位置のあいだは snapshot を読み直さず、位置が進んだら読み直す。送信されたら開く', async () => {
    register();
    snapshot = snap('7.0', 5, part('weighing', 1));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(api.snapshot).toHaveBeenCalledTimes(1);               // 位置が同じなら毎回は読まない
    work = summary({ seq: 6 });
    snapshot = snap('7.0', 6, part('weighing', 1));
    await ticks(6);
    expect(api.snapshot).toHaveBeenCalledTimes(2);               // 外場が入力を進めた → 確かめ直す。まだ出さない
    expect(fieldTabs()).toHaveLength(0);
    work = summary({ seq: 7 });
    snapshot = snap('7.0', 7, part('complete', 2));              // 「送信」
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    expect(api.registerPcTab).toHaveBeenCalledTimes(1);
    expect(fieldTabs()[0].items[0]).toMatchObject({ productName: '鉄くず', grossWeight: '7' });
    expect(api.snapshot).toHaveBeenCalledTimes(3);               // 開く時に同じ snapshot を使い回す（余計に読まない）
  });

  it('送信したあと reopen（weighing・version 3）しても、開いている標签は閉じず、送信後の変更は今までどおり同期する', async () => {
    register();
    const hook = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);
    work = summary({ seq: 9 });
    snapshot = snap('12.5', 9, part('weighing', 3));             // 送信後に外場が開き直して変更
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('12.5');   // 変更は同期される
    hook.unmount();
  });

  it('一度送ってから reopen 中の作業を、標签の無い PC が初めて見たときは開く（送信の履歴がある＝version>1）', async () => {
    register();
    snapshot = snap('7.0', 5, part('weighing', 3));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
  });
});

describe('商品目録が後から届いたとき（DT3 で見つかった: 標签の品名が空のまま）', () => {
  it('標签を先に作り、商品目録があとで届いても、同じ作業の品名が埋まる（作業の seq が変わらなくても）', async () => {
    register();
    const hook = renderHook(({ products }) => useFieldOrderTabs(products, api, 20), { initialProps: { products: [] as Product[] } });
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].items[0]).toMatchObject({ grossWeight: '7', productName: '' });   // 目録が無いので品名は空（重量は見える）
    hook.rerender({ products: PRODUCTS });                                                      // 商品目録が届く。作業の epoch/seq は同じ
    await ticks(8);
    expect(fieldTabs()[0].items[0].productName).toBe('鉄くず');
    expect(fieldTabs()[0].items[0].productId).toBe(7);
  });

  it('刷新（フックの作り直し）をまたいでも、目録が届いた時点で品名が埋まる', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs([], api, 20));
    await ticks(6);
    first.unmount();
    expect(fieldTabs()[0].items[0].productName).toBe('');
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()[0].items[0].productName).toBe('鉄くず');
  });

  it('入力者が品名を自分で直した行は、目録が届いても上書きしない', async () => {
    register();
    const hook = renderHook(({ products }) => useFieldOrderTabs(products, api, 20), { initialProps: { products: [] as Product[] } });
    await ticks(6);
    useSlipTabStore.getState().updateTabItem(fieldTabs()[0].id, 0, { productName: '手で入れた品名' });
    hook.rerender({ products: PRODUCTS });
    await ticks(8);
    expect(fieldTabs()[0].items[0].productName).toBe('手で入れた品名');
  });

  it('目録が最初から揃っているときは今までどおり 1 回で埋まり、余計に snapshot を読み直さない', async () => {
    register();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    expect(fieldTabs()[0].items[0].productName).toBe('鉄くず');
    expect(api.snapshot).toHaveBeenCalledTimes(1);
  });
});

describe('useFieldOrderTabs — 変化待ち（長ポーリング・大王 10-17「こちらで直せば向こうがすぐ変わる」）', () => {
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
  // 待ちの口つきの api。初回（null）は即答、2 回目以降はこちらが合図するまで返さない
  function withWait() {
    const pending: Array<(v: { token: string }) => void> = [];
    let n = 0;
    const wait = vi.fn((after: string | null) => {
      if (after === null) return Promise.resolve({ token: 'b:0' });
      return new Promise<{ token: string }>((resolve) => { pending.push(resolve); });
    });
    const signal = () => { n += 1; const all = pending.splice(0); all.forEach((r) => r({ token: `b:${n}` })); };
    return { api: { ...api, wait } as unknown as FieldOrderTabsApi, wait, signal, pending };
  }

  it('🔴 外場が書いた合図が来たら、3 秒の巡回を待たずにすぐ読み直して PC のタブへ映す', async () => {
    register();
    const w = withWait();
    renderHook(() => useFieldOrderTabs(PRODUCTS, w.api, 3000));
    await ticks(6);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('7');
    expect(w.pending).toHaveLength(1);                  // いまは待っている（時計では読まない）
    const lists = vi.mocked(api.list).mock.calls.length;
    work = summary({ seq: 6 });
    snapshot = snap('9.5', 6);
    await act(async () => { w.signal(); });
    await ticks(2);                                      // 100ms（3 秒の巡回より十分短い）
    expect(vi.mocked(api.list).mock.calls.length).toBe(lists + 1);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('9.5');
    expect(w.pending).toHaveLength(1);                  // 読み終えたらまた待ちに戻る（待ちは常に 1 本）
  });

  it('待ちの間は巡回の時計で読まない（3 秒たっても一覧を叩かない＝無駄な読みが増えない）', async () => {
    register();
    const w = withWait();
    renderHook(() => useFieldOrderTabs(PRODUCTS, w.api, 3000));
    await ticks(6);
    const lists = vi.mocked(api.list).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(vi.mocked(api.list).mock.calls.length).toBe(lists);
  });

  it('後端に待ちの口が無い（404・未配布）なら、従来どおり 3 秒ごとに読む（営業を止めない）', async () => {
    register();
    // 4 回目からは返さない：間を空けずに叩き直す作りだと、ここで止めないと試験ごと固まって何も言わない
    const wait = vi.fn(() => wait.mock.calls.length > 3 ? new Promise<never>(() => {}) : Promise.reject(httpError(404)));
    const noWait = { ...api, wait } as unknown as FieldOrderTabsApi;   // 描画ごとに作り直さない（作り直すと効果が毎回やり直しになる）
    renderHook(() => useFieldOrderTabs(PRODUCTS, noWait, 3000));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(1);
    expect(wait).toHaveBeenCalledTimes(1);              // 失敗してすぐ叩き直さない
    const lists = vi.mocked(api.list).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await ticks(2);
    expect(vi.mocked(api.list).mock.calls.length).toBeGreaterThan(lists);
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(wait).toHaveBeenCalledTimes(1);              // 60 秒は待ちの口を叩き直さない
  });

  it('🔴 読んでいる最中に届いた合図は捨てない（読み終えた直後にもう 1 回読む）', async () => {
    register();
    const w = withWait();
    renderHook(() => useFieldOrderTabs(PRODUCTS, w.api, 3000));
    await ticks(6);
    // 一覧の読みを途中で止め、その間に合図とページの表示を重ねる
    // この読みが返す一覧は「合図の時点」の古いもの（seq 5）。その後の変化（seq 7）は 2 つ目のきっかけでしか拾えない
    let release: () => void = () => {};
    const stale = work;
    vi.mocked(api.list).mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ items: [stale], nextToken: null } as never);
    }));
    await act(async () => { w.signal(); });
    await ticks(1);
    work = summary({ seq: 7 });
    snapshot = snap('11.0', 7);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });   // 読み中に 2 つ目のきっかけ
    await act(async () => { release(); });
    await ticks(4);
    expect(fieldTabs()[0].items[0].grossWeight).toBe('11');
  });

  it('裏に回っていたタブが表に戻ったら、次の合図を待たずにすぐ読む', async () => {
    register();
    const w = withWait();
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    renderHook(() => useFieldOrderTabs(PRODUCTS, w.api, 3000));
    await ticks(6);
    expect(fieldTabs()).toHaveLength(0);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await ticks(4);
    expect(fieldTabs()).toHaveLength(1);
  });
});

describe('useFieldOrderTabs × field-launch/1（外場メモ・戻し・印刷済み）', () => {
  const launchExtra = (over = {}) => ({
    workId: WORK, lifecycle: 'open', atCursor: { epoch: 1, seq: 5 }, fieldStatus: 'complete',
    remark: null, returned: null, lastReturn: null, printed: null, ...over,
  });
  const launchApi = () => ({
    ...api,
    extras: vi.fn(async () => [launchExtra({ remark: { text: '雨で濡れ', version: 1, updatedAtMs: 1 } })]),
    markPrinted: vi.fn(async () => launchExtra({ printed: { slipId: 42, slipNo: 1, printedAtMs: 9000 } })),
  }) as unknown as FieldOrderTabsApi & { extras: ReturnType<typeof vi.fn>; markPrinted: ReturnType<typeof vi.fn> };

  it('🔴 付帯事実を毎回読み、外場メモ・戻しをタブの札へ写す（この PC の deviceKey で）', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    expect(a.extras).toHaveBeenCalledWith('pc_key', [WORK], expect.anything());
    expect(fieldTabs()[0].fieldWork).toMatchObject({ remark: '雨で濡れ', returnedAt: null });
    a.extras.mockResolvedValue([launchExtra({ returned: { returnId: 'r1', returnedAtMs: 5000 } })]);
    await ticks(30);
    expect(fieldTabs()[0].fieldWork).toMatchObject({ remark: null, returnedAt: 5000 });
  });

  it('🔴 付帯事実が読めなくても一覧・開単は止めない（前の値のまま・状態は ok）', async () => {
    register();
    const a = launchApi();
    a.extras.mockRejectedValue(new Error('500'));
    const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    expect(result.current.status).toBe('ok');
  });

  describe('外場に見せる客の名（任務 3・名前だけ・後端の今の名と違う時だけ送る）', () => {
    const labelApi = () => {
      const a = launchApi() as ReturnType<typeof launchApi> & { customerLabel: ReturnType<typeof vi.fn> };
      let server: string | null = null;
      a.extras.mockImplementation(async () => [launchExtra(server === null ? {} : { customerLabel: server })]);
      a.customerLabel = vi.fn(async (_d: string, _w: string, label: string | null) => { server = label; return launchExtra(label === null ? {} : { customerLabel: label }); });
      return a;
    };

    it('🔴 客の名を打ったら 1 回だけ送る・後端が同じ名なら送らない・客を消したら null を送る', async () => {
      register();
      const a = labelApi();
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(8);
      expect(a.customerLabel).not.toHaveBeenCalled(); // 客が空・後端も空
      const id = fieldTabs()[0].id;
      useSlipTabStore.getState().updateTabFields(id, { customerName: '  山田 太郎 ' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      expect(a.customerLabel).toHaveBeenCalledWith('pc_key', WORK, '山田 太郎');
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      useSlipTabStore.getState().updateTabFields(id, { customerName: '' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(2);
      expect(a.customerLabel).toHaveBeenLastCalledWith('pc_key', WORK, null);
    });

    it('🔴 送れなくても業務は止めない・30 秒は送り直さず、その後もう一度', async () => {
      register();
      const a = labelApi();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      a.customerLabel.mockRejectedValueOnce(Object.assign(new Error('404'), { response: { status: 404 } }));
      const { result } = renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(8);
      useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { customerName: '山田' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('ok');
      expect(fieldTabs()).toHaveLength(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(21_000); });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(2);
      expect(a.customerLabel).toHaveBeenLastCalledWith('pc_key', WORK, '山田');
      warn.mockRestore();
    });

    it('🔴 別の PC が名を付けた来場で、本機のタブの客が空でも消さない（A #1567 探針）', async () => {
      register();
      const a = labelApi();
      a.extras.mockImplementation(async () => [launchExtra({ customerLabel: '山田' })]);
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(30);
      await ticks(30);
      expect(fieldTabs()).toHaveLength(1);
      expect(a.customerLabel).not.toHaveBeenCalled();
    });

    it('🔴 2 台が別の名を持っても書き合いを続けない（本機の名が変わった時だけ送る）', async () => {
      register();
      const a = labelApi();
      let server: string | null = '山田'; // 柜台の PC が付けた名
      a.extras.mockImplementation(async () => [launchExtra(server === null ? {} : { customerLabel: server })]);
      a.customerLabel.mockImplementation(async (_d: string, _w: string, label: string | null) => { server = label; return launchExtra({}); });
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(8);
      useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { customerName: '佐藤' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      expect(a.customerLabel).toHaveBeenLastCalledWith('pc_key', WORK, '佐藤');
      server = '山田'; // もう 1 台が書き戻した
      await ticks(30);
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
    });

    it('🔴 変化待ち（長ポーリング）の最中でも、本機で客の名を直したらすぐ送る（25 秒待たない・Codex #1567 P2）', async () => {
      register();
      const a = labelApi() as ReturnType<typeof labelApi> & { wait: ReturnType<typeof vi.fn> };
      a.wait = vi.fn((after: string | null) => after === null ? Promise.resolve({ token: 'b:0' }) : new Promise<{ token: string }>(() => undefined)) as unknown as typeof a.wait;
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
      await ticks(8);
      expect(fieldTabs()).toHaveLength(1);
      useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { customerName: '山田' });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
      await ticks(8);
      expect(a.customerLabel).toHaveBeenCalledWith('pc_key', WORK, '山田');
    });

    it('閉じた来場（final）には送らない', async () => {
      register();
      const a = labelApi();
      a.extras.mockImplementation(async () => [launchExtra({ lifecycle: 'final', printed: { slipId: 42, slipNo: 1, printedAtMs: 9000 } })]);
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(8);
      useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { customerName: '山田' });
      await ticks(30);
      expect(a.customerLabel).not.toHaveBeenCalled();
    });

    // A #1567 PASS 意見: 以下 3 件の変異が緑のまま生き残っていた（守りが薄い）
    it('🔴 後端に口が無い（api.customerLabel 無し・旧い後端）なら送らずに済ませ、付帯事実の読みを「つながらない」にしない', async () => {
      resetFieldReach();
      register();
      const a = launchApi(); // customerLabel を持たない
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
      await ticks(8);
      useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { customerName: '山田' });
      const before = a.extras.mock.calls.length;
      const samples: number[] = [];
      for (let i = 0; i < 7; i++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
        samples.push(fieldUnreachableMs());
      }
      expect(a.extras.mock.calls.length).toBeGreaterThan(before); // 名を持ったタブで読みの輪は回った
      expect(samples).toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect(fieldTabs()[0].fieldWork).toMatchObject({ remark: '雨で濡れ' });
      resetFieldReach();
    });

    it('🔴 送れた名は、後端の付帯事実がまだ名を返さない（読みが遅れている）間も送り直さない', async () => {
      register();
      const a = labelApi();
      a.extras.mockImplementation(async () => [launchExtra({})]); // 後端の読みが遅れて名を返さない
      a.customerLabel.mockImplementation(async () => launchExtra({}));
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(8);
      useSlipTabStore.getState().updateTabFields(fieldTabs()[0].id, { customerName: '山田' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      await ticks(30);
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
    });

    it('🔴 送っている間に名を打ち直したら、送れた後で新しい名をもう一度送る（新しい名を落とさない）', async () => {
      register();
      const a = labelApi();
      let release: (() => void) | undefined;
      a.customerLabel.mockImplementationOnce(() => new Promise((r) => { release = () => r(launchExtra({})); }));
      renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
      await ticks(8);
      const id = fieldTabs()[0].id;
      useSlipTabStore.getState().updateTabFields(id, { customerName: '山田' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1);
      expect(a.customerLabel).toHaveBeenLastCalledWith('pc_key', WORK, '山田');
      useSlipTabStore.getState().updateTabFields(id, { customerName: '佐藤' });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(1); // 1 本目がまだ返っていない
      await act(async () => { release!(); });
      await ticks(30);
      expect(a.customerLabel).toHaveBeenCalledTimes(2);
      expect(a.customerLabel).toHaveBeenLastCalledWith('pc_key', WORK, '佐藤');
    });
  });

  it('🔴 戻してある間に外場が直した読取の数を「変更 N か所」として数える', async () => {
    register();
    const a = launchApi();
    a.extras.mockResolvedValue([launchExtra({ returned: { returnId: 'r1', returnedAtMs: 5000 } })]);
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().patchFieldWork(id, { changesSinceReturn: 0 });
    work = summary({ seq: 9 });
    snapshot = snap('12.5', 9);
    await ticks(30);
    expect(fieldTabs()[0].fieldWork?.changesSinceReturn).toBe(1);
    // 直した欄（黄色「外場が変更」）: 総重量だけ
    expect(fieldTabs()[0].fieldWork?.returnMarks).toEqual({ 'field:r1': { cells: ['gross'] } });
    // 外場が読取を消した: 数に足し、行は消さずに「削除」と印す
    work = summary({ seq: 10 });
    snapshot = { ...snap('12.5', 10), readingSources: [] };
    await ticks(30);
    expect(fieldTabs()[0].fieldWork?.changesSinceReturn).toBe(2);
    expect(fieldTabs()[0].fieldWork?.returnMarks).toEqual({ 'field:r1': { row: 'removed' } });
    expect(fieldTabs()[0].items.some((it) => it.clientItemKey === 'field:r1')).toBe(true);
  });

  it('🔴 印刷済みを伝える前にタブを閉じても、閉じた後に伝え直す（伝わったら消す・タブは蘇らせない・#949 査読）', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabFields(id, { savedSlipId: 42 });
    useSlipTabStore.getState().setSlipStatus(id, 'PRINTED');
    a.markPrinted.mockRejectedValueOnce(new Error('net'));
    await ticks(30);
    expect(a.markPrinted).toHaveBeenCalledTimes(1);
    useSlipTabStore.getState().closeTab(id);
    expect(sessionStorage.getItem('field-print-mark-pending/1')).toContain(WORK);
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    await ticks(30);
    expect(a.markPrinted).toHaveBeenCalledTimes(2);
    expect(a.markPrinted).toHaveBeenLastCalledWith('pc_key', WORK, 42);
    expect(sessionStorage.getItem('field-print-mark-pending/1')).toBeNull();
    expect(fieldTabs()).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(a.markPrinted).toHaveBeenCalledTimes(2);
  });

  it('閉じた分の伝え直しは、同じ来場のタブが開いていればそのタブに任せる（二重に送らない）', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(30);
    expect(fieldTabs()).toHaveLength(1);
    sessionStorage.setItem('field-print-mark-pending/1', JSON.stringify([{ workId: WORK, shiftId: SHIFT, slipId: 41, actor: 7, at: Date.now() }]));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(a.markPrinted).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('field-print-mark-pending/1')).toContain(WORK);
  });

  it('🔴 戻し→外場が直して再送信が周の間に収まっても、その変更を数え落とさない（事実を先に読む・#949 査読）', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    // 次の周までに: 内場が戻し、外場が総重量を直し、送り直した（戻しはもう閉じている）
    a.extras.mockResolvedValue([launchExtra({ lastReturn: { returnId: 'r1', returnedAtMs: 5000, endedKind: 'RESENT', endedAtMs: 6000 } })]);
    work = summary({ seq: 9 });
    snapshot = snap('12.5', 9);
    await ticks(30);
    expect(fieldTabs()[0].fieldWork).toMatchObject({ resentAt: 6000, changesSinceReturn: 1, returnMarks: { 'field:r1': { cells: ['gross'] } } });
  });

  it('🔴 戻していない間の外場の変更は黄色に残さない（普段の入力は印さない）', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    // 次の周の付帯事実で 0 に戻るので、最後の姿だけでは「一瞬数えた」を見逃す —— 途中で一度でも印したら赤（#949 A 査読 tracknow）
    let everMarked = false;
    const stop = useSlipTabStore.subscribe((s) => {
      if (s.tabs.some((t) => t.fieldWork?.returnMarks !== undefined || (t.fieldWork?.changesSinceReturn ?? 0) > 0)) everMarked = true;
    });
    work = summary({ seq: 9 });
    snapshot = snap('12.5', 9);
    await ticks(30);
    expect(fieldTabs()[0].items.find((it) => it.clientItemKey === 'field:r1')?.grossWeight).toBe('12.5');
    expect(fieldTabs()[0].fieldWork?.returnMarks).toBeUndefined();
    expect(fieldTabs()[0].fieldWork?.changesSinceReturn ?? 0).toBe(0);
    stop();
    expect(everMarked).toBe(false);
  });

  it('🔴 印刷後まだ外場へ伝わっていないタブは伝え直す。失敗は 15 秒おき・ALREADY_FINAL で諦める・伝わったら呼ばない', async () => {
    register();
    const a = launchApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabFields(id, { savedSlipId: 42 });
    useSlipTabStore.getState().setSlipStatus(id, 'PRINTED');
    a.markPrinted.mockRejectedValueOnce(new Error('net'));
    await ticks(30);
    expect(a.markPrinted).toHaveBeenCalledTimes(1);
    expect(a.markPrinted).toHaveBeenCalledWith('pc_key', WORK, 42);
    expect(fieldTabs()[0].fieldWork?.printedAt ?? null).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    await ticks(30);
    expect(a.markPrinted).toHaveBeenCalledTimes(2);
    expect(fieldTabs()[0].fieldWork?.printedAt).toBe(9000);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(a.markPrinted).toHaveBeenCalledTimes(2);

    useSlipTabStore.getState().patchFieldWork(id, { printedAt: null });
    a.markPrinted.mockRejectedValueOnce(Object.assign(new Error('409'), { response: { status: 409, data: { error: { code: 'ALREADY_FINAL' } } } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(fieldTabs()[0].fieldWork?.printMarkGiveUp).toBe(true);
    const calls = a.markPrinted.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(40_000); });
    expect(a.markPrinted).toHaveBeenCalledTimes(calls);
  });
});

describe('useFieldOrderTabs ×「15 秒続けてつながらない」（D 草稿 v2 b・A 査読: 変化待ちの空振りで赤くしない）', () => {
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
  const extra = () => ({ workId: WORK, lifecycle: 'open', atCursor: { epoch: 1, seq: 5 }, fieldStatus: 'complete', remark: null, returned: { returnId: 'r1', returnedAtMs: 5000 }, lastReturn: null, printed: null });
  afterEach(() => resetFieldReach());

  it('🔴 変化待ちが 25 秒何も無く戻る間（外場は静か・つながっている）は 0 のまま', async () => {
    register();
    const pending: Array<(v: { token: string }) => void> = [];
    const wait = vi.fn((after: string | null) => after === null ? Promise.resolve({ token: 'b:0' }) : new Promise<{ token: string }>((r) => { pending.push(r); }));
    const a = { ...api, wait, extras: vi.fn(async () => [extra()]), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    for (let round = 0; round < 3; round++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(24_000); });
      expect(fieldUnreachableMs()).toBe(0);
      await act(async () => { pending.splice(0).forEach((r) => r({ token: `b:${round + 1}` })); });   // 25 秒の空振りで戻る
      await ticks(4);
      expect(fieldUnreachableMs()).toBe(0);
    }
  });

  it('🔴 変化待ちも付帯事実も落ち続けたら 15 秒で「つながらない」、通ったら 0 へ戻る', async () => {
    register();
    let down = true;
    const wait = vi.fn((after: string | null) => down ? Promise.reject(httpError(503)) : after === null ? Promise.resolve({ token: 'b:0' }) : new Promise<never>(() => {}));
    const extras = vi.fn(async () => { if (down) throw httpError(503); return [extra()]; });
    const a = { ...api, wait, extras, markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fieldUnreachableMs()).toBeGreaterThan(0);
    expect(fieldUnreachableMs()).toBeLessThan(15_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(fieldUnreachableMs()).toBeGreaterThanOrEqual(15_000);
    down = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect(fieldUnreachableMs()).toBe(0);
  });

  it('🔴 変化待ちが一度落ちた後に未配布（404）へ変わったら（巻き戻し・旧い後端）、前の失敗は残さない（#960 Codex P2）', async () => {
    register();
    let calls = 0;
    const wait = vi.fn(() => { calls += 1; return Promise.reject(httpError(calls === 1 ? 503 : 404)); });
    const a = { ...api, wait, extras: vi.fn(async () => [extra()]), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(fieldUnreachableMs()).toBe(0);
  });

  it('付帯事実だけが落ち続けても（変化待ちの口が無い後端・巡回は通る）15 秒で「つながらない」', async () => {
    register();
    const a = { ...api, extras: vi.fn(async () => { throw httpError(503); }), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });   // タブが開いた次の巡回（約 3 秒）で付帯事実を読み、落ちる
    expect(a.extras).toHaveBeenCalled();
    expect(fieldUnreachableMs()).toBeGreaterThan(0);
    expect(fieldUnreachableMs()).toBeLessThan(15_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });   // 最初に落ちた時から 15 秒を越える
    expect(fieldUnreachableMs()).toBeGreaterThanOrEqual(15_000);
  });

  it('巡回（一覧読み）が落ち続けても 15 秒で「つながらない」、読めたら 0', async () => {
    register();
    let down = true;
    const a = { ...api, list: vi.fn(async () => { if (down) throw httpError(503); return { items: [work], nextToken: null }; }), extras: vi.fn(async () => [extra()]), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    expect(fieldUnreachableMs()).toBeGreaterThanOrEqual(15_000);
    down = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(fieldUnreachableMs()).toBe(0);
  });

  it('🔴 変化待ちだけが落ち続けても（付帯事実・巡回は通る）15 秒で「つながらない」', async () => {
    register();
    const wait = vi.fn(() => Promise.reject(httpError(503)));
    const a = { ...api, wait, extras: vi.fn(async () => [extra()]), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    expect(wait).toHaveBeenCalled();
    expect(a.extras).toHaveBeenCalled();
    expect(fieldUnreachableMs()).toBeGreaterThanOrEqual(15_000);
  });

  it('🔴 変化待ちの口が未配布（404）なのは「つながらない」ではない（巡回で読む）', async () => {
    register();
    const wait = vi.fn(() => Promise.reject(httpError(404)));
    const a = { ...api, wait, extras: vi.fn(async () => [extra()]), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    expect(wait).toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(fieldUnreachableMs()).toBe(0);
  });

  it('付帯事実の口が未配布（404）なのは「つながらない」ではない', async () => {
    register();
    const a = { ...api, extras: vi.fn(async () => { throw httpError(404); }), markPrinted: vi.fn() } as unknown as FieldOrderTabsApi;
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 3000));
    await ticks(8);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(fieldUnreachableMs()).toBe(0);
  });
});


describe('外場で消された来場（D 草稿 v5 ③）', () => {
  const extra = (over = {}) => ({
    workId: WORK, lifecycle: 'open', atCursor: { epoch: 1, seq: 5 }, fieldStatus: 'complete',
    remark: null, returned: null, lastReturn: null, printed: null, deleted: null, ...over,
  });
  const deletedApi = () => ({ ...api, extras: vi.fn(async () => [extra()]) }) as unknown as FieldOrderTabsApi & { extras: ReturnType<typeof vi.fn> };
  beforeEach(() => { useFieldArrivalStore.setState({ deleted: [] }); });

  it('🔴 PC が触っていない札は自動で閉じ、青い一行「外場で削除されました」を残す（端末名・時刻つき）', async () => {
    register();
    const a = deletedApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', deleted: { kind: 'FIELD', atMs: 7000, by: 'DT3-1' } })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(0);
    expect(useFieldArrivalStore.getState().deleted).toEqual([{ workId: WORK, plateNo: '8', at: 7000, by: 'DT3-1' }]);
  });

  it('🔴 PC が単価を打った札は閉じず、入力を残したまま赤い帯（discardedAt・discardedBy）にする', async () => {
    register();
    const a = deletedApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().updateTabItem(id, 0, { unitPrice: '31' });
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', deleted: { kind: 'FIELD', atMs: 7000, by: 'DT3-1' } })]);
    await ticks(30);
    const tab = fieldTabs()[0];
    expect(tab.fieldWork).toMatchObject({ discardedAt: 7000, discardedBy: 'DT3-1' });
    expect(tab.items[0].unitPrice).toBe('31');
    expect(useFieldArrivalStore.getState().deleted).toHaveLength(0);
  });

  it('同じ店の閉じ（SAME_LOAD・deleted は null）や印刷済みの final は消されたことにしない', async () => {
    register();
    const a = deletedApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', deleted: null })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].fieldWork?.discardedAt).toBeUndefined();
  });

  it('🔴 旧い後端（deleted の欄が無い）: 印刷で閉じた final は消されたことにしない・印刷の無い final だけ消された扱い（A #1067 変異 legacyGone）', async () => {
    register();
    const a = deletedApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const legacy = (over = {}) => { const e: Record<string, unknown> = extra({ lifecycle: 'final', ...over }); delete e.deleted; return e; };
    a.extras.mockResolvedValue([legacy({ printed: { slipId: 5, slipNo: 101500, printedAtMs: 6000, forcedAtMs: null, voided: false } })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].fieldWork?.discardedAt).toBeUndefined();
    a.extras.mockResolvedValue([legacy()]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(0);
    expect(useFieldArrivalStore.getState().deleted).toHaveLength(1);
  });

  it('🔴 PC から回した札（origin PC）は触っていなくても閉じない: discardedAt は付くが isFieldDeleted は false・一行は kept・チン 1 回（A #1125 変異 if(false)）', async () => {
    register();
    const a = deletedApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().patchFieldWork(id, { origin: 'PC' });
    chime.mockClear();
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', deleted: { kind: 'FIELD', atMs: 7000, by: 'DT3-1' } })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(1);
    const tab = fieldTabs()[0];
    expect(tab.id).toBe(id);
    expect(tab.fieldWork).toMatchObject({ origin: 'PC', discardedAt: 7000, discardedBy: 'DT3-1' });
    expect(isFieldDeleted(tab)).toBe(false);
    expect(useFieldArrivalStore.getState().deleted).toEqual([{ workId: WORK, plateNo: '8', at: 7000, by: 'DT3-1', kept: true }]);
    expect(chime).toHaveBeenCalledTimes(1);
  });
});

describe('PC から回した札の最初の読取（A #1125 SEEN-EMPTY）', () => {
  it('🔴 既読が無いまま復元された origin PC の札は、送った値と同じ読取を「外場が変更」にしない・外場が変えた欄だけ光る', async () => {
    register();
    const first = renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(6);
    first.unmount();
    const id = fieldTabs()[0].id;
    useSlipTabStore.getState().patchFieldWork(id, { origin: 'PC' });
    useSlipTabStore.getState().updateTabItem(id, 0, { grossWeight: '7.0' });
    mem.clear();                                    // 既読（seen）が無い＝回した直後の再読込
    work = summary({ seq: 9 });
    snapshot = snap('7.0', 9);
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()[0].fieldWork?.changedCells).toBeUndefined();
    work = summary({ seq: 10 });
    snapshot = snap('12.50', 10);
    await ticks(8);
    expect(Object.keys(fieldTabs()[0].fieldWork?.changedCells?.['field:r1'] ?? {})).toEqual(['grossWeight']);
  });
});

describe('外場へ戻したまま閉じた札（大王 10-24 問答卡「关时问一句」①・「开单页弹提示」）', () => {
  const extra = (over = {}) => ({
    workId: WORK, lifecycle: 'open', atCursor: { epoch: 1, seq: 5 }, fieldStatus: 'complete',
    remark: null, returned: { returnId: 'r1', returnedAtMs: 5000 }, lastReturn: null, printed: null, deleted: null, ...over,
  });
  const parkedApi = () => ({ ...api, extras: vi.fn(async () => [extra()]) }) as unknown as FieldOrderTabsApi & { extras: ReturnType<typeof vi.fn> };
  beforeEach(() => { useFieldArrivalStore.setState({ deleted: [] }); });

  async function openThenPark(a: ReturnType<typeof parkedApi>) {
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    const tab = fieldTabs()[0];
    useSlipTabStore.getState().closeTab(tab.id);
    parkFieldWork({ workId: WORK, shiftId: SHIFT, plateNo: '8', at: Date.now() });
    await ticks(30);
  }

  it('外場がまだ直している間は開かず、覚えたまま', async () => {
    register();
    const a = parkedApi();
    await openThenPark(a);
    expect(fieldTabs()).toHaveLength(0);
    expect(Object.keys(loadParked())).toEqual([WORK]);
    expect(useFieldArrivalStore.getState().deleted).toHaveLength(0);
  });

  it('🔴 外場が送り直したら（lastReturn RESENT）この PC にもう一度開く', async () => {
    register();
    const a = parkedApi();
    await openThenPark(a);
    expect(fieldTabs()).toHaveLength(0);
    a.extras.mockResolvedValue([extra({ returned: null, lastReturn: { returnId: 'r1', returnedAtMs: 5000, endedKind: 'RESENT', endedAtMs: 6000 } })]);
    snapshot = snap('9.0', 6);
    work = summary({ seq: 6 });
    await ticks(40);
    expect(fieldTabs()).toHaveLength(1);
    expect(loadParked()).toEqual({});
  });

  it('🔴 外場が消したら浮いた一行（車番・端末・時刻）とチン 1 回、12 秒で消える・札は開かない', async () => {
    register();
    const a = parkedApi();
    await openThenPark(a);
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', deleted: { kind: 'FIELD', atMs: 7000, by: 'DT3-1' } })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(0);
    expect(useFieldArrivalStore.getState().deleted).toEqual([expect.objectContaining({ workId: WORK, plateNo: '8', at: 7000, by: 'DT3-1' })]);
    expect(chime).toHaveBeenCalledTimes(1);
    expect(loadParked()).toEqual({});
    await act(async () => { await vi.advanceTimersByTimeAsync(12_500); });
    expect(useFieldArrivalStore.getState().deleted).toHaveLength(0);
  });

  it('内場が閉じた（OFFICE）・刷った終わりは黙って忘れる', async () => {
    register();
    const a = parkedApi();
    await openThenPark(a);
    a.extras.mockResolvedValue([extra({ lifecycle: 'final', returned: null, deleted: { kind: 'OFFICE', atMs: 7000, by: '佐藤' } })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(0);
    expect(useFieldArrivalStore.getState().deleted).toHaveLength(0);
    expect(loadParked()).toEqual({});
  });

  it('🔴 その来場の札がこの PC で開いていれば置き場は読まない（開いた札の側が扱う・二重の一行／チンを出さない・A 変異 HK-OPENSKIP）', async () => {
    register();
    const a = parkedApi();
    renderHook(() => useFieldOrderTabs(PRODUCTS, a, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    parkFieldWork({ workId: WORK, shiftId: SHIFT, plateNo: '8', at: Date.now() });
    a.extras.mockResolvedValue([extra({ returned: null, lastReturn: { returnId: 'r1', returnedAtMs: 5000, endedKind: 'RESENT', endedAtMs: 6000 } })]);
    await ticks(30);
    expect(fieldTabs()).toHaveLength(1);
    expect(Object.keys(loadParked())).toEqual([WORK]);
    expect(chime).not.toHaveBeenCalled();
  });
});

describe('外場のゴミの読取（契約 field-gomi-contract §3・A 審査 #1224 意见 2）', () => {
  const GOMI = { id: 9, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', defaultPrice: 150, showOnEntry: true, sortOrder: 0 };
  const gomiSnap = (seq: number) => ({
    ...snap('7.0', seq),
    readingSources: [{ lineId: 'L1', readingId: 'g1', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: 'gomi', grossDecimal: '130', deductionDecimal: '0', tareDecimal: '10' } }],
  });

  it('ゴミの単価が取れない周は見送り、取れた周でゴミ行にする（品目の行にはしない）', async () => {
    register();
    snapshot = gomiSnap(5);
    gomiApi.mockReset().mockRejectedValue(new Error('500'));
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    expect(fieldTabs()[0].offSlipCharges ?? []).toEqual([]);
    expect(gomiApi).toHaveBeenCalled();
    gomiApi.mockResolvedValue({ data: GOMI });
    await ticks(8);
    const tab = fieldTabs()[0];
    expect(tab.offSlipCharges).toEqual([expect.objectContaining({ clientKey: 'field:g1', grossWeight: 130, tareWeight: 10, quantity: 120, unitPrice: 150 })]);
    expect(tab.items.some((i) => i.clientItemKey === 'field:g1')).toBe(false);
  });

  it('ゴミの読取が無い周は単価を取りに行かない', async () => {
    register();
    gomiApi.mockReset();
    renderHook(() => useFieldOrderTabs(PRODUCTS, api, 20));
    await ticks(8);
    expect(fieldTabs()).toHaveLength(1);
    expect(gomiApi).not.toHaveBeenCalled();
  });
});

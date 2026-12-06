// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { useFieldPcEdit } from './useFieldPcEdit';
import { noteFieldWork, resetFieldWriteBack, useFieldWriteBack } from './useFieldWriteBack';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { startEditLogRecording, useSlipEditLogStore } from '../stores/useSlipEditLogStore';
import { pcPlacedReading, resetFieldPcEdit } from '../utils/fieldPcEdit';
import type { FieldPcEditApi, FieldWriteBackApi } from '../api/fieldSharedWork';
import type { FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

/**
 * PC で足した行・消した行・直した車番を外場へ（大王 10-30「我在pc上修改内容，明细等，外场没有任何变化」）。
 */
const WORK = 'w1';
function snap(extra: { readingId: string; lineId: string; gross: string; productId: string }[] = []): FieldSnapshot {
  const rows = [{ readingId: 'r1', lineId: 'L1', gross: '100', productId: '7' }, ...extra];
  return {
    workId: WORK, atCursor: { epoch: 1, seq: 9 + extra.length },
    kernel: { result: { state: { workId: WORK, epoch: 1, seq: 9, lifecycle: 'open',
      lines: Object.fromEntries(rows.map((r) => [r.lineId, { lineId: r.lineId, version: 4, fence: 2, readings: {} }])), deletedLineIds: [], deletedReadingIds: [] }, leases: [], leaseAsOfMs: 0 } },
    fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 1, seq: 1 } }, sourceStates: [] },
    readingSources: rows.map((r) => ({ lineId: r.lineId, readingId: r.readingId, currentLineVersion: 4, sourceStatus: 'AUTHORITATIVE',
      recordedSource: { productId: r.productId, grossDecimal: r.gross, deductionDecimal: '0', unitCode: 'kg', masterRevision: 'm'.repeat(64) } })),
  } as unknown as FieldSnapshot;
}
const refused = (code: string) => Object.assign(new Error(code), { response: { status: 409, data: { error: { code } } } });
let api: { pcEdit: ReturnType<typeof vi.fn> };
let tabId: string;
const store = () => useSlipTabStore.getState();
const tab = () => store().tabs.find((t) => t.id === tabId)!;
const settle = async (ms = 1600) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); }); };
const mount = () => renderHook(() => useFieldPcEdit(api as unknown as FieldPcEditApi));
const addAluminium = () => act(() => { store().updateTabItem(tabId, 1, { productId: 8, productName: 'アルミサッシ', grossWeight: '300.0' }); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetFieldWriteBack();
  resetFieldPcEdit();
  useLayoutStore.setState({ locale: 'ja-JP' });
  store().closeAllTabs();
  tabId = store().openFieldWorkTab({ workId: WORK, shiftId: 's1', callNumber: 1, plate: { number: '1234', region: null, class: null, kana: null } }).tabId;
  store().applyFieldReadings(tabId, [{ readingId: 'r1', productId: '7', productName: '鉄くず', gross: '100', deduction: '0' }], () => '0', Date.now(), undefined, false);
  noteFieldWork(WORK, 'pc_key', 'viewer_1', snap());
  api = { pcEdit: vi.fn(async (_d: string, _r: string, req: { workId: string; add: { readingId: string }[]; remove: string[] }) =>
    ({ workId: req.workId, added: req.add.map((a) => a.readingId), removed: req.remove, plateChanged: false })) };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('useFieldPcEdit', () => {
  it('🔴 PC で足した行は手が止まって送る（鍵を付けてから・重量は外場の形へ揃える）', async () => {
    mount();
    addAluminium();
    await settle(1000);
    expect(api.pcEdit).not.toHaveBeenCalled();   // 打っている途中は送らない
    await settle();
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
    const [device, , req] = api.pcEdit.mock.calls[0];
    expect(device).toBe('pc_key');
    expect(req.workId).toBe(WORK);
    expect(req.remove).toEqual([]);
    expect(req.plate).toBeNull();
    expect(req.add).toHaveLength(1);
    expect(req.add[0]).toMatchObject({ itemId: '8', weight: '300', tareWeight: '0', dustRate: '0', deductionWeight: '0' });
    const id: string = req.add[0].readingId;
    expect(id).toMatch(/^pc-/);
    expect(tab().items[1]).toMatchObject({ clientItemKey: `field:${id}`, grossWeight: '300', productName: 'アルミサッシ' });
    // 外場の snapshot に現れるまで、送った値を前回値として覚えている
    expect(pcPlacedReading(WORK, id)).toMatchObject({ productId: '8', gross: '300' });
    await settle(5000);
    expect(api.pcEdit).toHaveBeenCalledTimes(1);   // 届いた行を送り直さない
  });

  it('🔴 PC で消した外場の行を送る', async () => {
    mount();
    act(() => { store().clearTabItemRow(tabId, 0); });
    await settle();
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
    expect(api.pcEdit.mock.calls[0][2]).toMatchObject({ add: [], remove: ['r1'], plate: null });
  });

  it('🔴 打ちかけの「300.」も 300 として送り、行の重量を 0 にしない', async () => {
    mount();
    act(() => { store().updateTabItem(tabId, 1, { productId: 8, productName: 'アルミサッシ', grossWeight: '300.' }); });
    await settle();
    expect(api.pcEdit.mock.calls[0][2].add[0]).toMatchObject({ weight: '300' });
    expect(tab().items[1]).toMatchObject({ grossWeight: '300' });
  });

  it('🔴 消した行を送る前に元に戻したら（Ctrl+Z）、外場にも同じ中身の行が残る', async () => {
    useSlipEditLogStore.getState()._reset();
    const stopLog = startEditLogRecording();
    mount();
    act(() => { store().clearTabItemRow(tabId, 0); });
    act(() => { useSlipEditLogStore.getState().undo(tabId); });
    stopLog();
    await settle(5000);
    // 取り消しは中身を戻すが外場の鍵は戻さない（updateTabItem は品目が変われば鍵を外す）→ 消して同じ中身を足し直す
    const sent = api.pcEdit.mock.calls.map((c) => c[2]);
    const removed = sent.flatMap((r) => r.remove);
    const added = sent.flatMap((r) => r.add);
    expect(removed.filter((id: string) => !added.some((a: { readingId: string }) => a.readingId === id))).toEqual(['r1']);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ itemId: '7', weight: '100' });
    expect(tab().items[0]).toMatchObject({ clientItemKey: `field:${added[0].readingId}`, productName: '鉄くず' });
  });

  it('🔴 足した行の応答が失われた後に消したら、消すのも送る（届いていたかもしれない）', async () => {
    api.pcEdit.mockRejectedValueOnce(new Error('Network Error'));
    mount();
    addAluminium();
    await settle();
    const id = api.pcEdit.mock.calls[0][2].add[0].readingId;
    act(() => { store().clearTabItemRow(tabId, 1); });
    await settle(4100);
    expect(api.pcEdit).toHaveBeenCalledTimes(2);
    expect(api.pcEdit.mock.calls[1][2]).toMatchObject({ add: [], remove: [id] });
    expect(pcPlacedReading(WORK, id)).toBeUndefined();
  });

  it('🔴 消した行を送る前に同じ外場の行がタブへ戻ったら（外場の読取を映し直した等）、その削除は送らない', async () => {
    mount();
    act(() => { store().clearTabItemRow(tabId, 0); });
    act(() => { store().updateTabItem(tabId, 0, { clientItemKey: 'field:r1' }); });   // 鍵だけ戻す（品目は変えない＝鍵が外れない）
    expect(tab().items.some((it) => it.clientItemKey === 'field:r1')).toBe(true);
    await settle(5000);
    expect(api.pcEdit.mock.calls.flatMap((c) => c[2].remove)).not.toContain('r1');
  });

  it('🔴 消した行が通信で断られたら、次の周でも消すのを送り直す（落とさない）', async () => {
    api.pcEdit.mockRejectedValueOnce(new Error('Network Error'));
    mount();
    act(() => { store().clearTabItemRow(tabId, 0); });
    await settle();
    expect(api.pcEdit.mock.calls[0][2].remove).toEqual(['r1']);
    await settle(4100);
    expect(api.pcEdit).toHaveBeenCalledTimes(2);
    expect(api.pcEdit.mock.calls[1][2].remove).toEqual(['r1']);
    await settle(5000);
    expect(api.pcEdit).toHaveBeenCalledTimes(2);   // 届いた後は送らない
  });

  it('🔴 PC で直した車番を送る。外場の車番を映しただけの変化は送り返さない', async () => {
    mount();
    act(() => { store().updateTabFields(tabId, { plateNo: '5678' }); });
    await settle();
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
    expect(api.pcEdit.mock.calls[0][2].plate).toEqual({ number: '5678', region: '', class: '', kana: '' });
    act(() => { store().applyFieldPlate(tabId, { number: '5678', region: '', class: '', kana: '' }, { number: '9999', region: '', class: '', kana: '' }, Date.now()); });
    expect(tab().plateNo).toBe('9999');
    await settle();
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
  });

  it('通信で断られたら同じ読取 ID で送り直し、続けて断られたら 1 行だけ知らせる（PC の行は残す）', async () => {
    api.pcEdit.mockRejectedValue(new Error('Network Error'));
    mount();
    addAluminium();
    await settle();
    const id = api.pcEdit.mock.calls[0][2].add[0].readingId;
    await settle(4100);
    await settle(4100);
    expect(api.pcEdit).toHaveBeenCalledTimes(3);
    expect(api.pcEdit.mock.calls[2][2].add[0].readingId).toBe(id);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(tab().items[1]).toMatchObject({ productName: 'アルミサッシ', grossWeight: '300' });
  });

  it('🔴 伝票になった作業（WORK_NOT_EDITABLE）は送るのをやめ、足した行は普通の PC の行へ戻す', async () => {
    api.pcEdit.mockRejectedValue(refused('WORK_NOT_EDITABLE'));
    mount();
    addAluminium();
    await settle();
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
    expect(tab().items[1].clientItemKey ?? '').not.toMatch(/^field:/);
    expect(tab().items[1]).toMatchObject({ productName: 'アルミサッシ' });
    await settle(10_000);
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('印刷した伝票（PRINTED）は送らない（外場は伝票になって閉じている）', async () => {
    act(() => { store().setSlipStatus(tabId, 'PRINTED'); });
    mount();
    addAluminium();
    await settle(5000);
    expect(api.pcEdit).not.toHaveBeenCalled();
  });

  it('外場へ戻してある間は送らない', async () => {
    act(() => { store().patchFieldWork(tabId, { returnedAt: Date.now() }); });
    mount();
    addAluminium();
    act(() => { store().clearTabItemRow(tabId, 0); });
    await settle(5000);
    expect(api.pcEdit).not.toHaveBeenCalled();
  });

  it('🔴 足した行が外場に現れるまで、書き戻し（correctReading）は送らず失敗も出さない。現れた後に直した値は送る', async () => {
    const wb = { lease: vi.fn(async () => ({ result: { outcome: 'accepted', reasonCode: null, lineVersion: 5, fence: 3 } })),
      correctReading: vi.fn(async (_body: { readingId: string; lineId: string }) => ({ result: { outcome: 'accepted', reasonCode: null, changed: true, affectedLines: [] } })),
      catalogItem: vi.fn(async (productId: string) => ({ productId, unitCode: 'kg', masterRevision: 'm'.repeat(64) })),
      snapshot: vi.fn(async () => snap()) };
    renderHook(() => useFieldWriteBack(wb as unknown as FieldWriteBackApi));
    mount();
    addAluminium();
    await settle();
    await settle(3000);
    expect(wb.correctReading).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    const id: string = api.pcEdit.mock.calls[0][2].add[0].readingId;
    noteFieldWork(WORK, 'pc_key', 'viewer_1', snap([{ readingId: id, lineId: 'L2', gross: '300', productId: '8' }]));
    await settle(3000);
    expect(wb.correctReading).not.toHaveBeenCalled();   // 外場の記録と同じ
    act(() => { store().updateTabItem(tabId, 1, { grossWeight: '320' }); });
    await settle(3000);
    expect(wb.correctReading).toHaveBeenCalledTimes(1);
    expect(wb.correctReading.mock.calls[0][0]).toMatchObject({ readingId: id, lineId: 'L2' });
    expect(api.pcEdit).toHaveBeenCalledTimes(1);
  });
});

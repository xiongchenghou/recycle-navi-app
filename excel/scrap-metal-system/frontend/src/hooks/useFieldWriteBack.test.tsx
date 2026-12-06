// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { noteFieldWork, pcHeldReadings, resetFieldWriteBack, useFieldWriteBack } from './useFieldWriteBack';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { returnTabToField } from '../utils/fieldLaunchActions';
import type { FieldLaunchExtra } from '../utils/fieldLaunch';
import type { FieldWriteBackApi } from '../api/fieldSharedWork';
import type { FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { pcAcceptedReading, resetPcAccepted } from '../utils/fieldPcEdit';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

/**
 * PC で直した外場の行を外場へ書き戻す（①-b-2）: 欄に入れば札（presence）・止まれば送る（版だけで判定・借りは取らない）・出れば札を下ろす。
 * 版ずれは読み直して PC が直した格だけ重ね直す（11-09 ② 同時編集）。断られても PC の値は残す。
 */
const WORK = 'w1';
/** recorded=false: 外場が読取をまだ記録していない（量っている途中）。記録済みの行は外場がもう入力していない（fieldLineSettled） */
function snap(gross = '100', version = 4, fence = 2, recorded = true, deduction = '0'): FieldSnapshot {
  return {
    workId: WORK, atCursor: { epoch: 1, seq: 9 },
    kernel: { result: { state: { workId: WORK, epoch: 1, seq: 9, lifecycle: 'open', lines: { L1: { lineId: 'L1', version, fence, readings: {} } }, deletedLineIds: [], deletedReadingIds: [] }, leases: [], leaseAsOfMs: 0 } },
    fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 1, seq: 1 } }, sourceStates: [] },
    readingSources: [{ lineId: 'L1', readingId: 'r1', currentLineVersion: version, sourceStatus: 'AUTHORITATIVE',
      recordedSource: recorded ? { productId: '7', grossDecimal: gross, deductionDecimal: deduction, unitCode: 'kg', masterRevision: 'm'.repeat(64) } : null }],
  } as unknown as FieldSnapshot;
}
let api: { presence: ReturnType<typeof vi.fn>; correctReading: ReturnType<typeof vi.fn>; catalogItem: ReturnType<typeof vi.fn>; snapshot: ReturnType<typeof vi.fn> };
let tabId: string;
let input: HTMLInputElement;
let other: HTMLInputElement;
const store = () => useSlipTabStore.getState();
const flushAll = async () => { for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetFieldWriteBack();
  resetPcAccepted();
  useLayoutStore.setState({ locale: 'ja-JP' });
  store().closeAllTabs();
  tabId = store().openFieldWorkTab({ workId: WORK, shiftId: 's1', callNumber: 1, plate: { number: '12', region: null, class: null, kana: null } }).tabId;
  store().applyFieldReadings(tabId, [{ readingId: 'r1', productId: '7', productName: '鉄くず', gross: '100', deduction: '0' }], () => '0', Date.now(), undefined, false);
  useSlipTabStore.setState({ activeTabId: tabId });   // 外場のタブは開いても前へ出ない（PC が開いているタブを奪わない）
  noteFieldWork(WORK, 'pc_key', 'viewer_1', snap());
  let v = 4; const f = 2;
  api = {
    presence: vi.fn(async (b: { workId: string; lineId: string }) => ({ workId: b.workId, lineId: b.lineId, mine: true, holderRef: 'PC', expiresAtMs: 0 })),
    correctReading: vi.fn(async () => { v += 1; return { result: { outcome: 'accepted', reasonCode: null, changed: true, affectedLines: [{ lineId: 'L1', lineVersion: v, fence: f }] } }; }),
    catalogItem: vi.fn(async (productId: string) => ({ productId, unitCode: 'kg', masterRevision: 'm'.repeat(64) })),
    snapshot: vi.fn(async () => snap('100', v, f)),
  };
  document.body.innerHTML = '';
  input = document.createElement('input'); input.setAttribute('data-entry-row', '0'); document.body.appendChild(input);
  other = document.createElement('input'); document.body.appendChild(other);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const mount = () => renderHook(() => useFieldWriteBack(api as unknown as FieldWriteBackApi));
const rowIndex = () => store().tabs.find((t) => t.id === tabId)!.items.findIndex((it) => it.clientItemKey === 'field:r1');

describe('useFieldWriteBack', () => {
  it('🔴 外場の行の欄へ入ると札を立て、直して手が止まれば借りを取らず版だけで correctReading、出れば札を下ろす', async () => {
    mount();
    expect(rowIndex()).toBe(0);
    act(() => { input.focus(); });
    await flushAll();
    expect(api.presence).toHaveBeenCalledTimes(1);
    expect(api.presence.mock.calls[0][0]).toEqual({ action: 'enter', workId: WORK, lineId: 'L1', deviceKey: 'pc_key' });
    expect(pcHeldReadings(WORK).has('r1')).toBe(true);
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '120' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.correctReading).not.toHaveBeenCalled();   // 打っている途中は送らない
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(1);
    const body = api.correctReading.mock.calls[0][0];
    expect(body).toMatchObject({ readingId: 'r1', lineId: 'L1', expectedVersion: 4, fence: 2, masterRevision: 'm'.repeat(64), pendingContext: null });   // 札は版・柵を動かさない
    expect(body.inputs).toEqual({ itemId: '7', unitCode: 'kg', weight: '120', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    expect(api.presence).toHaveBeenCalledTimes(1);   // 欄に居る間は下ろさない
    await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
    expect(api.presence.mock.calls[1][0]).toMatchObject({ action: 'renew', lineId: 'L1' });   // 25 秒ごとに延ばす
    act(() => { other.focus(); });
    await flushAll();
    expect(api.presence.mock.calls.map((c) => c[0].action)).toEqual(['enter', 'renew', 'leave']);
    expect(pcHeldReadings(WORK).has('r1')).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(api.presence).toHaveBeenCalledTimes(3);   // 下ろした後は延ばさない
  });

  it('🔴 外場が PC の直しを受け付けたら、その値と行の版を覚える（外場が後から直した時の前回値・大王 11-08「后改的赢」）', async () => {
    mount();
    act(() => { input.focus(); });
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '150.0' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(1);
    expect(pcAcceptedReading(WORK, 'r1')).toEqual({ epoch: 1, lineVersion: 5, value: { productId: '7', gross: '150', deduction: '0', tare: '0', dustRate: '0' } });
  });

  it('🔴 札が立たなくても（網・旧い後端）書き込みは送る', async () => {
    api.presence.mockRejectedValue(new Error('404'));
    mount();
    act(() => { input.focus(); });
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '125' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('外場の値のまま（取り込んだだけ・同じ数の書き方違い）なら送らない', async () => {
    mount();
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '100.0' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await flushAll();
    expect(api.correctReading).not.toHaveBeenCalled();
    expect(api.presence).not.toHaveBeenCalled();
  });

  it('🔴 外場が入力中（札あり）の行へ入っても札を立てるだけで、取り上げない・書き込みも止めない', async () => {
    mount();
    act(() => { store().applyFieldBusy(tabId, [{ lineId: 'L1', readingIds: ['r1'], until: Date.now() + 60_000, fence: 1 }]); });
    act(() => { input.focus(); });
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '128' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.presence.mock.calls.map((c) => c[0].action)).toEqual(['enter']);
    expect(api.correctReading).toHaveBeenCalledTimes(1);
  });

  it('欄の外で変わっても（品目の選び直し等）送る（札は欄に入った時だけ）', async () => {
    mount();
    act(() => { store().updateTabItem(tabId, 0, { weightDeduction: '3' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.presence).not.toHaveBeenCalled();
    expect(api.correctReading.mock.calls[0][0].inputs.deductionWeight).toBe('3');
  });

  it('🔴 版ずれが 3 回続いたら止めて toast。PC の値は消さず、同じ値は繰り返し送らない', async () => {
    api.correctReading.mockResolvedValue({ result: { outcome: 'rejected', reasonCode: 'VERSION_CONFLICT' } });
    mount();
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '130' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(3);
    expect(api.snapshot).toHaveBeenCalledTimes(3);   // 断られるたびに読み直す
    expect(toast.error).toHaveBeenCalledWith('外場へ反映できませんでした（この PC の入力はそのまま残っています）', expect.anything());
    expect(store().tabs.find((t) => t.id === tabId)!.items[0].grossWeight).toBe('130');
    act(() => { store().updateTabItem(tabId, 0, { amount: '1' }); });   // 外場の欄でない変更では送らない
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    act(() => { store().updateTabItem(tabId, 0, { weightDeduction: '' }); });   // 欄は動いたが送る値は同じ（空＝0）＝断られた値を繰り返さない
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(3);
  });

  it('版ずれ以外（行が消えた等）で断られたら読み直さず止める', async () => {
    api.correctReading.mockResolvedValue({ result: { outcome: 'rejected', reasonCode: 'TARGET_DELETED' } });
    mount();
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '131' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(1);
    expect(api.snapshot).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('網が落ちて correctReading が投げたら送り直さず止める（結果不明を二重に送らない）・toast 1 回・PC の値は残す（A 査読 #1479 P9）', async () => {
    api.correctReading.mockRejectedValue(new Error('network'));
    mount();
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '132' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(1);
    expect(api.snapshot).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(store().tabs.find((t) => t.id === tabId)!.items[0].grossWeight).toBe('132');
  });

  it('送れない形（総重量が空・正味が負）は送らない', async () => {
    mount();
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '10', weightDeduction: '20' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await flushAll();
    expect(api.correctReading).not.toHaveBeenCalled();
  });

  describe('🔴 外場が snapshot の後に行を変えていた（#917 査読）', () => {
    // 後端の格の書き込みを真似る小さな相手（11-09: 借りも柵も見ず、期待した版が違えば VERSION_CONFLICT）。
    // conflicting: 外場が書き続けていて、PC が読み直しても毎回その間に版が進む
    let server: { version: number; fence: number; gross: string; deduction: string; conflicting: boolean };
    const fake = () => {
      api.correctReading = vi.fn(async (b: { expectedVersion: number; inputs: { weight: string; deductionWeight: string } }) => {
        if (server.conflicting) server.version += 1;
        if (b.expectedVersion !== server.version) return { result: { outcome: 'rejected', reasonCode: 'VERSION_CONFLICT' } };
        server.version += 1;
        server.gross = b.inputs.weight;
        server.deduction = b.inputs.deductionWeight;
        return { result: { outcome: 'accepted', reasonCode: null, changed: true, affectedLines: [{ lineId: 'L1', lineVersion: server.version, fence: server.fence }] } };
      });
      api.snapshot = vi.fn(async () => snap(server.gross, server.version, server.fence, true, server.deduction));
    };
    beforeEach(() => { server = { version: 4, fence: 2, gross: '100', deduction: '0', conflicting: false }; fake(); });

    it('🔴 外場が PC の知らない間に別の格を直していたら、読み直して外場の最新に PC が直した格だけ重ねて送る', async () => {
      server.version = 8; server.deduction = '5';   // 外場が PC の知らない間に重量引を 5 へ
      mount();
      act(() => { store().updateTabItem(tabId, 0, { grossWeight: '140' }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      await flushAll();
      expect(api.correctReading).toHaveBeenCalledTimes(2);
      const second = api.correctReading.mock.calls[1][0];
      expect(second.expectedVersion).toBe(8);   // 古い版を送り直さない
      expect(second.requestId).not.toBe(api.correctReading.mock.calls[0][0].requestId);
      expect(second.inputs).toMatchObject({ weight: '140', deductionWeight: '5' });   // 外場の重量引を黙って 0 へ戻さない
      expect(server.gross).toBe('140');
      expect(server.deduction).toBe('5');
      expect(toast.error).not.toHaveBeenCalled();
      // 重ねて送った外場の重量引 5 はまだ PC の行に無い（行は 0）—— 受け付けの記録は PC の行に在る格だけ（Codex #1569 P1）
      const acc = pcAcceptedReading(WORK, 'r1');
      expect(acc?.value.gross).toBe('140');
      expect(acc?.value).not.toHaveProperty('deduction');
    });

    it('🔴 読み直したら外場がもう同じ値にしていたなら、送り直さない', async () => {
      server.version = 8; server.gross = '145';
      mount();
      act(() => { store().updateTabItem(tabId, 0, { grossWeight: '145' }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      await flushAll();
      expect(api.correctReading).toHaveBeenCalledTimes(1);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('断られた値は覚えたままにせず、外場が行を進めた新しい snapshot が届いたら送り直す', async () => {
      server.conflicting = true;   // 外場が書き続けていて 3 回とも断られる
      mount();
      act(() => { store().updateTabItem(tabId, 0, { grossWeight: '150' }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      await flushAll();
      expect(api.correctReading).toHaveBeenCalledTimes(3);
      expect(server.gross).toBe('100');
      expect(toast.error).toHaveBeenCalledTimes(1);
      // 外場が手を止めた。行が進んだ snapshot が届けば、同じ PC の値をもう一度送る
      server.conflicting = false; server.version += 1;
      noteFieldWork(WORK, 'pc_key', 'viewer_1', snap(server.gross, server.version, server.fence));
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      await flushAll();
      expect(api.correctReading).toHaveBeenCalledTimes(4);
      expect(server.gross).toBe('150');
      // 自分の書き込みで進んだだけの版（外場は何もしていない）では、送れた値を繰り返し送らない
      noteFieldWork(WORK, 'pc_key', 'viewer_1', snap(server.gross, server.version, server.fence));
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      await flushAll();
      expect(api.correctReading).toHaveBeenCalledTimes(4);
    });

    describe('🔴 外場へ戻してある間は送らない（#917 A 査読: 後端は lifecycle が open のまま受け付けてしまう）', () => {
      const returnedExtra: FieldLaunchExtra = {
        workId: WORK, lifecycle: 'open', atCursor: { epoch: 1, seq: 10 }, fieldStatus: 'weighing',
        remark: null, returned: { returnId: 'ret1', returnedAtMs: 1000 }, lastReturn: null, printed: null,
      } as unknown as FieldLaunchExtra;
      beforeEach(() => {
        sessionStorage.clear();
        useAuthStore.setState({ token: 't', operatorId: 7, role: 'ADMIN' });
        sessionStorage.setItem('field-viewer/1:7:LIVE:s1', JSON.stringify({ deviceKey: 'pc_key' }));
      });

      it('探針 A: 断られていた PC の値を、戻した後に外場が量り直して手を離しても送り直さない', async () => {
        server.conflicting = true;   // 外場が書き続けていて PC の 150 は断られる
        mount();
        act(() => { store().updateTabItem(tabId, 0, { grossWeight: '150' }); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
        await flushAll();
        expect(api.correctReading).toHaveBeenCalledTimes(3);
        api.correctReading.mockClear();
        const launch = { returnToField: vi.fn(async () => returnedExtra), cancelReturn: vi.fn(), markPrinted: vi.fn() };
        await act(async () => { expect(await returnTabToField(tabId, launch)).toBe('ok'); });
        // 外場が量り直して 200 を記録し、手を離した（行が進む）
        server.gross = '200'; server.version += 2; server.conflicting = false;
        noteFieldWork(WORK, 'pc_key', 'viewer_1', snap(server.gross, server.version, server.fence));
        await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
        await flushAll();
        expect(api.correctReading).not.toHaveBeenCalled();
        expect(server.gross).toBe('200');
      });

      it('探針 B: 戻す直前（手が止まる前）の入力は戻す前に送り切り、戻した後の入力は送らない', async () => {
        mount();
        act(() => { store().updateTabItem(tabId, 0, { grossWeight: '160' }); });
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        const order: string[] = [];
        const launch = { returnToField: vi.fn(async () => { order.push(`return@${server.gross}`); return returnedExtra; }), cancelReturn: vi.fn(), markPrinted: vi.fn() };
        await act(async () => { expect(await returnTabToField(tabId, launch)).toBe('ok'); });
        expect(order).toEqual(['return@160']);   // 160 は戻す前に届いている
        expect(api.correctReading).toHaveBeenCalledTimes(1);
        // 戻した後: 欄へ入っても札を立てず、値が変わっても送らない
        act(() => { input.focus(); });
        act(() => { store().updateTabItem(tabId, 0, { grossWeight: '170' }); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
        await flushAll();
        expect(api.correctReading).toHaveBeenCalledTimes(1);
        expect(api.presence).not.toHaveBeenCalled();
        expect(server.gross).toBe('160');
      });

      it('欄に居て札を立てていても、戻したら下ろす（外場が量り直すのを「内場が入力中」で塞がない）', async () => {
        mount();
        act(() => { input.focus(); });
        await flushAll();
        expect(api.presence.mock.calls.map((c) => c[0].action)).toEqual(['enter']);
        const launch = { returnToField: vi.fn(async () => returnedExtra), cancelReturn: vi.fn(), markPrinted: vi.fn() };
        await act(async () => { expect(await returnTabToField(tabId, launch)).toBe('ok'); });
        await flushAll();
        expect(api.presence.mock.calls.map((c) => c[0].action)).toEqual(['enter', 'leave']);
        expect(pcHeldReadings(WORK).has('r1')).toBe(false);
      });

      it('目録を待つ間に戻した（別の PC・付帯事実の取り込み）なら、送る瞬間に止める', async () => {
        let unit: (v: { productId: string; unitCode: string; masterRevision: string }) => void = () => undefined;
        api.catalogItem = vi.fn(() => new Promise((ok) => { unit = ok; }));
        mount();
        act(() => { store().updateTabItem(tabId, 0, { grossWeight: '175' }); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
        await flushAll();
        expect(api.catalogItem).toHaveBeenCalledTimes(1);
        act(() => { store().patchFieldWork(tabId, { returnedAt: 2000 }); });
        await act(async () => { unit({ productId: '7', unitCode: 'kg', masterRevision: 'm'.repeat(64) }); });
        await flushAll();
        expect(api.correctReading).not.toHaveBeenCalled();
        expect(server.gross).toBe('100');
        expect(toast.error).not.toHaveBeenCalled();   // 送らなかったのは失敗ではない
      });

      it('戻すの答えを待つ間に手が止まった値は待ち、戻せなかったら送る（入力を捨てない）', async () => {
        mount();
        let answer: (v: unknown) => void = () => undefined;
        const launch = {
          returnToField: vi.fn(() => new Promise((_ok, ng) => { answer = ng; })), cancelReturn: vi.fn(), markPrinted: vi.fn(),
        } as unknown as Parameters<typeof returnTabToField>[1];
        let done: Promise<unknown> = Promise.resolve();
        await act(async () => { done = returnTabToField(tabId, launch); await Promise.resolve(); });
        act(() => { store().updateTabItem(tabId, 0, { grossWeight: '165' }); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
        await flushAll();
        expect(api.correctReading).not.toHaveBeenCalled();
        await act(async () => { answer(new Error('net')); await done; });
        await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
        await flushAll();
        expect(api.correctReading).toHaveBeenCalledTimes(1);
        expect(server.gross).toBe('165');
      });
    });
  });

  it('外場のタブでない普通の伝票では何も送らない', async () => {
    mount();
    act(() => { store().addTab(); });
    const plain = store().activeTabId;
    act(() => { store().updateTabItem(plain, 0, { grossWeight: '50', productId: 7, productName: '鉄くず' }); });
    act(() => { input.focus(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await flushAll();
    expect(api.presence).not.toHaveBeenCalled();
    expect(api.correctReading).not.toHaveBeenCalled();
  });

  it('🔴 送る順番を待つ間に外場の直し（重量引 5）が行へ入ったら、送る値はいまの行から取る —— 古い行の重量引 0 で外場を戻さない（Codex #1479 P1）', async () => {
    let release!: () => void;
    let calls = 0;
    api.correctReading.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) await new Promise<void>((r) => { release = r; });
      return { result: { outcome: 'accepted', reasonCode: null, changed: true, affectedLines: [{ lineId: 'L1', lineVersion: 6 + calls, fence: 2 }] } };
    });
    mount();
    act(() => { input.focus(); });
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '120' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    await flushAll();
    expect(api.correctReading).toHaveBeenCalledTimes(1);   // 1 本目は答え待ち
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '130' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });   // 2 本目は値を作って順番待ち（その時の行の重量引は 0）
    // 外場が同じ行の重量引を 5 に直した: 帳簿と（この PC が入力中の行の手を入れていない格へ）行の両方へ入る
    act(() => {
      noteFieldWork(WORK, 'pc_key', 'viewer_1', snap('120', 6, 2, true, '5'));
      store().applyFieldReadings(tabId, [{ readingId: 'r1', productId: '7', productName: '鉄くず', gross: '120', deduction: '5', prev: { productId: '7', productName: '鉄くず', gross: '100', deduction: '0' }, held: true }], () => '0', Date.now(), undefined, false);
    });
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
    await flushAll();
    const last = api.correctReading.mock.calls.at(-1)![0] as { inputs: { weight: string; deductionWeight: string } };
    expect(last.inputs.weight).toBe('130');
    expect(last.inputs.deductionWeight).toBe('5');
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import IpadArrivalCards from './IpadArrivalCards';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useSignedArrivalStore } from '../../stores/useSignedArrivalStore';
import { useNoIdCueStore } from '../../stores/useNoIdCueStore';
import { usePrintCueStore } from '../../stores/usePrintCueStore';
import { DRAFT_EPOCH } from '../../utils/draftStorage';
import type { CounterIdExitRequest, CounterSignedArrival } from '../../api/counter';
import type { SlipTabState } from '../../types';

const chime = vi.hoisted(() => vi.fn(() => 'played'));
vi.mock('../../utils/arrivalChime', () => ({ playArrivalChime: chime }));

/**
 * 🔴 開単頁を一度も開いていない PC（現金日結などで F5・朝いちばんに /cash から開いた）でも札が出る
 * （1.1 が 2026-10-17 に手元で再現）。
 *
 * <p>タブ帳簿は開単頁が開いたときに下書きから戻る。それまで帳簿は空なので、
 * 「手元に開いているタブの受付だけ札にする」という判断がテスト受付・営業受付を問わず
 * <b>全部を落としていた</b> —— 後端の答えには「証明書がない」も署名到着も載っているのに、札は 0 枚。
 * 開単頁へ一度移ると出る（帳簿が戻るから）ので、見ている場所によって出たり出なかったりした。</p>
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, name: string, plateNo: string): SlipTabState => ({ ...emptyTab, id, customerName: name, plateNo });
const noId = (sessionId: string, pcTabKey: string): CounterIdExitRequest =>
  ({ sessionId, pcTabKey, plateNo: '9093', requestedAt: '2026-10-17T15:00:03', recommended: 'CUSTOMER_INPUT', storedCopy: false });
const signed = (sessionId: string, pcTabKey: string): CounterSignedArrival =>
  ({ sessionId, pcTabKey, plateNo: '1234', submittedAt: '2026-10-17T15:01:00' });

let saved: Map<string, string>;

beforeEach(() => {
  saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  chime.mockClear();
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  // 頁を読み込んだ直後の帳簿: 空の 1 枚だけ・まだ下書きから戻していない
  useSlipTabStore.setState({ tabs: [emptyTab], tabOrder: [emptyTab.id], activeTabId: emptyTab.id, initialized: false });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' } });
  useSignedArrivalStore.setState({ cards: [], dismissed: new Set(), soundLocked: false });
  useNoIdCueStore.setState({ cards: [], dismissed: new Set(), soundLocked: false, pending: null });
  usePrintCueStore.setState({ byTab: {}, chimed: new Set() });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** 開単頁で 1 秒ごとに書かれていた下書き（F5 の前の状態） */
function draftWith(tabs: SlipTabState[], activeTabId: string) {
  saved.set('slip-draft-tabs', JSON.stringify({
    tabs, tabOrder: tabs.map((x) => x.id), activeTabId, savedAt: Date.now(), epoch: DRAFT_EPOCH,
  }));
}

function mount() {
  return render(
    <MemoryRouter initialEntries={['/cash']}>
      <IpadArrivalCards />
    </MemoryRouter>,
  );
}

function poll(extra: Record<string, unknown>) {
  act(() => { useCounterDeviceStore.setState({ state: { readiness: 'READY', ...extra } }); });
}

describe('🔴 開単頁を開く前でも札が出る', () => {
  it('「証明書がない」と署名到着の札が出て、名前は下書きのタブから。チンは 1 回', () => {
    draftWith([tab('t93', '山田 花子', '9093'), tab('t12', '', '1234')], 't12');
    mount();

    poll({ idExitRequests: [noId('s1', 't93')], arrivals: [signed('s2', 't12')] });

    expect(screen.getByTestId('no-id-cue-who').textContent).toBe('車番 9093 · 山田 花子様');
    expect(screen.getAllByTestId('ipad-arrival-card').map((c) => c.getAttribute('data-session-id'))).toEqual(['s2']);
    expect(chime).toHaveBeenCalledTimes(1);
  });

  it('札から跳ぶと、そのタブが開く（空のタブへ落ちない）', () => {
    draftWith([tab('t93', '山田 花子', '9093'), tab('t12', '', '1234')], 't12');
    mount();
    poll({ idExitRequests: [noId('s1', 't93')] });

    fireEvent.click(screen.getByTestId('no-id-cue-customer'));

    expect(useSlipTabStore.getState().activeTabId).toBe('t93');
  });

  it('知らせが無ければ帳簿に触れない（開単頁の初回復元はそのまま開単頁が行う）', () => {
    draftWith([tab('t93', '山田 花子', '9093')], 't93');
    mount();
    poll({ idExitRequests: [], arrivals: [] });
    expect(useSlipTabStore.getState().initialized).toBe(false);
    expect(useSlipTabStore.getState().tabs.map((x) => x.id)).toEqual([emptyTab.id]);
  });

  it('陽性対照: 下書きに無いタブ（別の PC の受付）は、帳簿を戻しても札にしない', () => {
    draftWith([tab('t93', '山田 花子', '9093')], 't93');
    mount();
    poll({ idExitRequests: [noId('s1', 'other-pc')] });
    expect(screen.queryByTestId('no-id-cue-card')).toBeNull();
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import IpadArrivalCards from './IpadArrivalCards';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useSignedArrivalStore } from '../../stores/useSignedArrivalStore';
import { usePrintCueStore } from '../../stores/usePrintCueStore';
import type { SlipTabState } from '../../types';

/**
 * 🔴 署名が届いたら、どの画面に居ても札が出る —— ただし<b>焦点を奪わない・勝手に跳ばない</b>
 * （大王 2026-09-26）。打っている数字が別の伝票へ入るのが最悪の壊れ方。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, name: string): SlipTabState => ({ ...emptyTab, id, customerName: name });

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useSlipTabStore.setState({ tabs: [tab('t54', '成田'), tab('t60', '佐藤'), tab('t87', '')], activeTabId: 't87' });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' } });
  useSignedArrivalStore.setState({ cards: [], dismissed: new Set(), soundLocked: false });
  usePrintCueStore.setState({ byTab: {}, chimed: new Set() });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <input data-testid="typing" />
      <IpadArrivalCards />
    </MemoryRouter>,
  );
}

function arrive() {
  act(() => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY', arrivals: [
      { sessionId: 's-a', pcTabKey: 't54', plateNo: '54', submittedAt: '2026-09-26T09:00:00' },
      { sessionId: 's-b', pcTabKey: 't60', plateNo: '60', submittedAt: '2026-09-26T09:01:00' },
    ] } });
  });
}

describe('署名到着の札', () => {
  it('2 件同時なら 2 枚。名前は手元のタブから。打っている欄の焦点を奪わない', () => {
    mount();
    const typing = screen.getByTestId('typing');
    typing.focus();

    arrive();

    const cards = screen.getAllByTestId('ipad-arrival-card');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('車番 54 成田様：署名が届きました');
    expect(document.activeElement).toBe(typing);
    // 勝手に跳ばない
    expect(useSlipTabStore.getState().activeTabId).toBe('t87');
  });

  it('F8 で一番新しい署名のタブへ跳び、その札を下ろす', () => {
    mount();
    arrive();

    fireEvent.keyDown(window, { key: 'F8' });

    expect(useSlipTabStore.getState().activeTabId).toBe('t60');
    expect(screen.getAllByTestId('ipad-arrival-card').map((c) => c.getAttribute('data-session-id')))
      .toEqual(['s-a']);
  });

  it('「あとで」で下ろした札は、次の輪詢でも戻ってこない', () => {
    mount();
    arrive();

    fireEvent.click(screen.getAllByText('あとで')[0]);
    arrive();

    expect(screen.getAllByTestId('ipad-arrival-card')).toHaveLength(1);
  });

  it('受け取られたら（未受取から消えたら）札も消える', () => {
    mount();
    arrive();
    act(() => { useCounterDeviceStore.setState({ state: { readiness: 'READY' } }); });

    expect(screen.queryByTestId('ipad-arrival-card')).toBeNull();
  });
});

describe('F8 と印刷待ち（大王 2026-10-13 方案 B）', () => {
  function mountWithExecute() {
    return render(
      <MemoryRouter initialEntries={['/history']}>
        <input data-testid="typing" />
        <div data-order-tab-id="t54"><button data-tour="btn-execute">印刷 54</button></div>
        <div data-order-tab-id="t60"><button data-tour="btn-execute">印刷 60</button></div>
        <IpadArrivalCards />
      </MemoryRouter>,
    );
  }

  it('印刷待ちのタブへ跳び、そのタブの実行釦へ焦点を置く（印刷はしない・Enter は人が押す）', () => {
    mountWithExecute();
    usePrintCueStore.setState({ byTab: { t60: 'waiting' } });
    fireEvent.keyDown(window, { key: 'F8' });
    expect(useSlipTabStore.getState().activeTabId).toBe('t60');
    expect(document.activeElement?.textContent).toBe('印刷 60');
  });

  it('署名が届いたタブ（受け取る）が先 —— 受け取らないと印刷できない', () => {
    mountWithExecute();
    usePrintCueStore.setState({ byTab: { t54: 'waiting' } });
    arrive();
    fireEvent.keyDown(window, { key: 'F8' });
    expect(useSlipTabStore.getState().activeTabId).toBe('t60');
    expect(document.activeElement?.textContent).not.toBe('印刷 54');
  });

  it('「確認済」（販売の印刷済み）は行き先にしない。印刷待ちが無ければ F8 は何もしない', () => {
    mountWithExecute();
    usePrintCueStore.setState({ byTab: { t54: 'printedConfirmed' } });
    const typing = screen.getByTestId('typing');
    typing.focus();
    fireEvent.keyDown(window, { key: 'F8' });
    expect(useSlipTabStore.getState().activeTabId).toBe('t87');
    expect(document.activeElement).toBe(typing);
  });
});

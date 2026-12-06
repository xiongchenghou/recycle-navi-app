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
import type { CounterResidentWait } from '../../api/counter';
import type { SlipTabState } from '../../types';

const chime = vi.hoisted(() => vi.fn(() => 'played'));
vi.mock('../../utils/arrivalChime', () => ({ playArrivalChime: chime }));
const closeIpad = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../../api/counter', async (original) => ({ ...(await original<typeof import('../../api/counter')>()), closeCounterIpad: closeIpad }));
// 実物の tick は前の試験の分が後から届いて state を上書きする（札が消えて見える）
vi.mock('../../stores/useCounterDeviceStore', async (original) => ({
  ...(await original<typeof import('../../stores/useCounterDeviceStore')>()),
  refreshCounterDispatch: vi.fn(() => Promise.resolve()),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (original) => {
  const real = await original<typeof import('sonner')>();
  return { ...real, toast: Object.assign(real.toast, { error: toastError }) };
});

/**
 * 裁定 181 ②: 客が確認してから 5 分（後端が数える）PC が閉じないと、右上に「iPad がまだ前のお客様のままです（記入待ち）」。
 * 焦点を奪わない・勝手に跳ばない。押すとそのタブへ跳び、印刷の釦へ焦点（印刷すれば iPad が戻る）。消えるのは後端が載せなくなったとき。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string): SlipTabState => ({ ...emptyTab, id });

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  chime.mockClear();
  closeIpad.mockReset();
  closeIpad.mockImplementation(() => Promise.resolve());
  toastError.mockClear();
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useSlipTabStore.setState({ tabs: [tab('t54'), tab('t87')], activeTabId: 't87' });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' } });
  useSignedArrivalStore.setState({ cards: [], dismissed: new Set(), soundLocked: false });
  useNoIdCueStore.setState({ cards: [], dismissed: new Set(), soundLocked: false, pending: null });
  usePrintCueStore.setState({ byTab: {}, chimed: new Set() });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <input data-testid="typing" />
      <div data-order-tab-id="t54"><button data-tour="btn-execute">印刷 54</button></div>
      <IpadArrivalCards />
    </MemoryRouter>,
  );
}
const poll = (residentWait?: CounterResidentWait) =>
  act(() => { useCounterDeviceStore.setState({ state: { readiness: 'READY', residentWait } }); });

describe('裁定 181 ② 記入待ちの札', () => {
  it('後端が載せなければ何も出さない', () => {
    mount();
    poll(undefined);
    expect(screen.queryByTestId('pc-resident-wait-card')).toBeNull();
  });

  it('出る・焦点を奪わない・跳ばない・鳴らさない。押すとそのタブへ跳ぶ。載らなくなれば消える', () => {
    mount();
    const typing = screen.getByTestId('typing');
    typing.focus();
    poll({ sessionId: 's1', pcTabKey: 't54', plateNo: '54', waitedMinutes: 6 });

    const card = screen.getByTestId('pc-resident-wait-card');
    expect(card.textContent).toContain('iPad がまだ前のお客様のままです（記入待ち）');
    expect(card.textContent).toContain('車号 54 ・ 確定から 6 分');
    expect(document.activeElement).toBe(typing);
    expect(useSlipTabStore.getState().activeTabId).toBe('t87');
    expect(chime).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('pc-resident-wait-open'));
    expect(useSlipTabStore.getState().activeTabId).toBe('t54');

    poll(undefined);
    expect(screen.queryByTestId('pc-resident-wait-card')).toBeNull();
  });

  it('この PC に無いタブ: 開く釦は出さず、iPad を待機へ戻す釦を出す（出口のない札にしない）。押すと閉じて札が消える', async () => {
    mount();
    poll({ sessionId: 's1', pcTabKey: 'elsewhere', plateNo: '54', waitedMinutes: 5 });
    expect(screen.getByTestId('pc-resident-wait-card').textContent).toContain('この PC にこの伝票は開いていません');
    expect(screen.queryByTestId('pc-resident-wait-open')).toBeNull();

    await act(async () => { fireEvent.click(screen.getByTestId('pc-resident-wait-close')); });
    expect(closeIpad).toHaveBeenCalledWith('s1');
    expect(screen.queryByTestId('pc-resident-wait-card')).toBeNull();
  });

  it('開いているタブでも iPad を待機へ戻せる（開く釦と並ぶ）', async () => {
    mount();
    poll({ sessionId: 's1', pcTabKey: 't54', plateNo: '54', waitedMinutes: 5 });
    expect(screen.getByTestId('pc-resident-wait-open')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId('pc-resident-wait-close')); });
    expect(closeIpad).toHaveBeenCalledWith('s1');
  });

  it('閉じられなければ札を残して失敗を言う（黙って消さない）', async () => {
    closeIpad.mockImplementation(() => Promise.reject(new Error('net')));
    mount();
    poll({ sessionId: 's1', pcTabKey: 'elsewhere', plateNo: '54', waitedMinutes: 5 });
    await act(async () => { fireEvent.click(screen.getByTestId('pc-resident-wait-close')); });
    expect(screen.getByTestId('pc-resident-wait-card')).toBeTruthy();
    expect(toastError).toHaveBeenCalled();
    expect((screen.getByTestId('pc-resident-wait-close') as HTMLButtonElement).disabled).toBe(false);
  });

  it('同じ受付が次の輪詢で載っても、閉じた札は戻さない。別の受付の札は出す', async () => {
    mount();
    poll({ sessionId: 's1', pcTabKey: 'elsewhere', plateNo: '54', waitedMinutes: 5 });
    await act(async () => { fireEvent.click(screen.getByTestId('pc-resident-wait-close')); });
    poll({ sessionId: 's1', pcTabKey: 'elsewhere', plateNo: '54', waitedMinutes: 6 });
    expect(screen.queryByTestId('pc-resident-wait-card')).toBeNull();
    poll({ sessionId: 's2', pcTabKey: 'elsewhere', plateNo: '55', waitedMinutes: 5 });
    expect(screen.getByTestId('pc-resident-wait-card').getAttribute('data-session-id')).toBe('s2');
  });

  it('閉じた後に後端の札が消えたら隠すのをやめる: 同じ受付で明細を送り直して再確認した 2 回目の札は出す', async () => {
    mount();
    poll({ sessionId: 's1', pcTabKey: 'elsewhere', plateNo: '54', waitedMinutes: 5 });
    await act(async () => { fireEvent.click(screen.getByTestId('pc-resident-wait-close')); });
    poll(undefined);
    poll({ sessionId: 's1', pcTabKey: 'elsewhere', plateNo: '54', waitedMinutes: 5 });
    expect(screen.getByTestId('pc-resident-wait-card').getAttribute('data-session-id')).toBe('s1');
    expect(screen.getByTestId('pc-resident-wait-close')).toBeTruthy();
  });
});

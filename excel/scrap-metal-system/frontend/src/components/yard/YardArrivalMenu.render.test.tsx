// @vitest-environment jsdom
//
// ☰ の「カメラ（来車）」の区（裁定 256〔仮番〕・D 稿 ⑨）。
// - 読み取りが切なら区ごと無い（今日と同じ）
// - 一覧は車の有無・カメラの生死で高さを変えない（裁定 111・240）
// - 「この車は不要」はその席で灰になり「取り消す」が出る（確認窓なし）
// - 行を押す＝いまのタブの預填をその車へ。タブが預填を受けられない形なら押せない
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { YardArrival, YardArrivalSnapshot } from '../../api/yardArrivals';

const api = vi.hoisted(() => ({
  list: vi.fn(() => new Promise(() => {})), wait: vi.fn(() => new Promise(() => {})),
  dismiss: vi.fn(), restore: vi.fn(), plateImage: vi.fn(() => Promise.reject(new Error('none'))),
}));
vi.mock('../../api/yardArrivals', () => ({ yardArrivalApi: api }));
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

import YardArrivalMenu from './YardArrivalMenu';
import { useYardArrivalStore } from '../../hooks/useYardArrivals';
import { useYardPrefillStore } from '../../hooks/useYardPrefill';
import { useLayoutStore } from '../../stores/useLayoutStore';

const car = (id: number, plateNo: string, firstSeenAt: string): YardArrival =>
  ({ id, plateNo, region: '湘南', classNo: '330', kana: 'す', full: true, seenAt: firstSeenAt, firstSeenAt });
const snap = (arrivals: YardArrival[], extra: Partial<YardArrivalSnapshot> = {}): YardArrivalSnapshot =>
  ({ token: 't', enabled: true, cameraOnline: true, now: '2026-11-10T10:30:00', arrivals, ...extra });
const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useYardPrefillStore.setState({ choices: {}, marks: {}, dismissed: [], active: { tabId: 'T1', accepts: true, prefillKey: '1111' } });
});
afterEach(() => {
  cleanup();
  useYardArrivalStore.setState({ snapshot: null });
  Object.values(api).forEach((f) => f.mockClear());
});

const listBox = () => screen.getByTestId('yard-arrival-list');

describe('YardArrivalMenu', () => {
  it('読み取りが切なら区ごと出ない', () => {
    useYardArrivalStore.setState({ snapshot: snap([], { enabled: false }) });
    render(<YardArrivalMenu />);
    expect(screen.queryByTestId('yard-arrival-menu')).toBeNull();
  });

  it('一覧の高さは 0 台・5 台・カメラ停止で同じ（3 行分）', () => {
    useYardArrivalStore.setState({ snapshot: snap([]) });
    const { rerender } = render(<YardArrivalMenu />);
    const h0 = listBox().style.height;
    expect(h0).toBe('98px');
    expect(within(listBox()).getByText('待機中の車はありません')).toBeTruthy();

    const five = [1, 2, 3, 4, 5].map((i) => car(i, `${i}${i}${i}${i}`, `2026-11-10T10:0${i}:00`));
    act(() => { useYardArrivalStore.setState({ snapshot: snap(five) }); });
    rerender(<YardArrivalMenu />);
    expect(screen.getAllByTestId('yard-seat')).toHaveLength(5);
    expect(listBox().style.height).toBe(h0);

    act(() => { useYardArrivalStore.setState({ snapshot: snap(five, { cameraOnline: false }) }); });
    rerender(<YardArrivalMenu />);
    expect(screen.getByTestId('yard-camera-state').textContent).toBe('カメラ未接続');
    expect(listBox().style.height).toBe(h0);
  });

  it('最初に写った新しい順・預填中の席に印', () => {
    useYardArrivalStore.setState({ snapshot: snap([car(1, '1111', '2026-11-10T10:01:00'), car(2, '2222', '2026-11-10T10:05:00')]) });
    render(<YardArrivalMenu />);
    const seats = screen.getAllByTestId('yard-seat');
    expect(seats.map((s) => s.getAttribute('data-state'))).toEqual(['waiting', 'prefill']);
    expect(seats[0].textContent).toContain('22-22');
    expect(seats[1].textContent).toContain('・預填中');
  });

  it('行を押すと、いまのタブの選びがその車になる。受けられないタブでは押せない', () => {
    useYardArrivalStore.setState({ snapshot: snap([car(1, '1111', '2026-11-10T10:01:00'), car(2, '2222', '2026-11-10T10:05:00')]) });
    const { rerender } = render(<YardArrivalMenu />);
    fireEvent.click(within(screen.getAllByTestId('yard-seat')[0]).getAllByRole('button')[0]);
    expect(useYardPrefillStore.getState().choices.T1).toEqual({ chosenKey: '2222' });

    act(() => { useYardPrefillStore.setState({ active: { tabId: 'T1', accepts: false, prefillKey: null } }); });
    rerender(<YardArrivalMenu />);
    const pick = within(screen.getAllByTestId('yard-seat')[0]).getAllByRole('button')[0] as HTMLButtonElement;
    expect(pick.disabled).toBe(true);
  });

  it('「この車は不要」→ 同じ席で灰＋取り消す（後端が外しても残る）→ 取り消すで戻る', async () => {
    const a = car(1, '1111', '2026-11-10T10:01:00');
    const b = car(2, '2222', '2026-11-10T10:05:00');
    useYardArrivalStore.setState({ snapshot: snap([a, b]) });
    api.dismiss.mockResolvedValueOnce(snap([a]));
    render(<YardArrivalMenu />);
    // 2222 は上の席
    fireEvent.click(within(screen.getAllByTestId('yard-seat')[0]).getByTestId('yard-seat-dismiss'));
    await flush();
    expect(api.dismiss).toHaveBeenCalledWith(2);
    const seats = screen.getAllByTestId('yard-seat');
    expect(seats.map((s) => s.getAttribute('data-state'))).toEqual(['dismissed', 'prefill']);
    expect(seats[0].textContent).toContain('不要にしました');

    api.restore.mockResolvedValueOnce(snap([a, b]));
    fireEvent.click(within(seats[0]).getByText('取り消す'));
    await flush();
    expect(api.restore).toHaveBeenCalledWith(2);
    expect(screen.getAllByTestId('yard-seat').map((s) => s.getAttribute('data-state'))).toEqual(['waiting', 'prefill']);
  });
});

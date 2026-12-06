// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../api/counter', async (orig) => ({ ...await orig<typeof import('../api/counter')>(),
  listCounterShifts: api.list, getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }) }));
vi.mock('../components/counter/WatchOcrScreenButton', () => ({ default: () => null }));
vi.mock('../components/counter/RegisteredTerminalsPanel', () => ({ default: () => <div data-testid="registered-terminals" /> }));
vi.mock('../components/PageHeader', () => ({ default: ({ title }: { title: string }) => <h1>{title}</h1> }));
import CounterTodayPage from './CounterTodayPage';
import { useCounterDeviceStore, __resetCounterDeviceDriverForTest } from '../stores/useCounterDeviceStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';

const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const LIVE = { id: 'l', mode: 'LIVE', code: null, openedBy: '山田', openedAt: '2026-10-19T08:30:00', devices: [
  { id: 'a', name: '1 台目', joinedAt: '2026-10-19T08:31:00', lastSeenAt: '2026-10-19T10:20:00', network: 'SAME', registeredTerminalId: 'term-a', todayOnly: false },
  { id: 'c', name: '3 台目', joinedAt: '2026-10-19T10:15:00', lastSeenAt: '2026-10-19T10:20:00', network: 'OTHER', registeredTerminalId: null, todayOnly: false },
  { id: 'u', name: '4 台目', joinedAt: '2026-10-19T10:16:00', lastSeenAt: null, network: 'UNKNOWN', registeredTerminalId: null, todayOnly: true },
] };
const TEST = { id: 't', mode: 'TEST', code: '305718', openedBy: '大王', openedAt: '2026-10-19T21:10:00', devices: [] };

let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  __resetCounterDeviceDriverForTest();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.list.mockReset().mockResolvedValue([LIVE, TEST]);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ role: null }); });

describe('今日の受付（大王 2026-10-19 草稿 v1 ①・v2）', () => {
  it('🔴 「未登録の端末を通さない」がオン（後端が営業の回のコードを返さない）なら、登録済みの端末だけがつながると言う。テストの回はコードを出す', async () => {
    render(<CounterTodayPage />);
    await flush();
    const live = screen.getByTestId('counter-shift-LIVE');
    expect(within(live).queryByTestId('counter-shift-code-LIVE')).toBeNull();
    expect(within(live).getByText(/登録済みの OCR 端末は、受付の頁を開くと自動でここに並びます/)).toBeTruthy();
    expect(within(screen.getByTestId('counter-shift-TEST')).getByTestId('counter-shift-code-TEST').textContent).toBe('305 718');
  });

  it('🔴 移行中（第 1 段）は後端が営業の回のコードを返す —— 未登録の端末のために出し、移行中と言う', async () => {
    api.list.mockResolvedValue([{ ...LIVE, code: '482913' }, TEST]);
    render(<CounterTodayPage />);
    await flush();
    const live = screen.getByTestId('counter-shift-LIVE');
    expect(within(live).getByTestId('counter-shift-code-LIVE').textContent).toBe('482 913');
    expect(within(live).getByText(/^移行中：/)).toBeTruthy();
    // 営業の回のコードを「テストのコード」と呼ばない（2026-11-04 走査で発見）
    expect(within(live).getByText('今日のコード')).toBeTruthy();
    expect(within(live).queryByText('テストのコード')).toBeNull();
    expect(within(screen.getByTestId('counter-shift-TEST')).getByText('テストのコード')).toBeTruthy();
  });

  it('登録済み端末の一覧を同じ頁に出す（操作員も今日だけのコードを出せる）', async () => {
    render(<CounterTodayPage />);
    await flush();
    expect(screen.getByTestId('registered-terminals')).toBeTruthy();
  });

  it('各平板のネットワーク・「新」・黄色の行。PC は自分では選ばない（どの丸も空）', async () => {
    render(<CounterTodayPage />);
    await flush();
    const rows = screen.getAllByTestId('counter-shift-device');
    expect(rows.map((r) => r.dataset.network)).toEqual(['SAME', 'OTHER', 'UNKNOWN']);
    expect(within(rows[0]).getByText('同じネットワーク')).toBeTruthy();
    expect(within(rows[1]).getByText('⚠ 別のネットワーク')).toBeTruthy();
    expect(within(rows[2]).getByText('不明')).toBeTruthy();
    expect(rows.every((r) => within(r).queryByText('新') != null)).toBe(true);
    // 今日だけの端末は札を付けて黄色（草稿 v2）
    expect(within(rows[2]).getByText('今日だけ')).toBeTruthy();
    expect(within(rows[0]).queryByText('今日だけ')).toBeNull();
    expect(screen.getByTestId('counter-today-other-note')).toBeTruthy();
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios.every((r) => !r.checked)).toBe(true);
  });

  it('「この PC から送る」を押せばそれが送り先・確かめも済む（「新」が消える）', async () => {
    render(<CounterTodayPage />);
    await flush();
    fireEvent.click(screen.getAllByRole('radio')[0]);
    await flush();
    expect(useCounterDeviceStore.getState().dispatch?.deviceId).toBe('a');
    // 🔴 登録端末は端末の id で覚える（翌日に行が変わっても確かめ直さない）
    expect(useCounterDeviceStore.getState().confirmed).toContain('term-a');
    expect(storage.get('counter_default_terminal')).toBe('term-a');
    const rows = screen.getAllByTestId('counter-shift-device');
    expect(within(rows[0]).queryByText('新')).toBeNull();
    expect((screen.getAllByRole('radio')[0] as HTMLInputElement).checked).toBe(true);
  });

  // 🔴 権限監査 F5（#1647・裁定 276）: 判断は canOpenTestShift だが、頁がそれを<b>使っている</b>ことは純関数の試験では守れない。
  //    頁の `canOpenTestShift(role) &&` を外すと操作員にも口が出て、押した瞬間に後端の 403 を踏む（変異で確かめた）
  it('🔴 テストの回が開いていないとき、「テスト開始」の口は管理者にだけ出す（操作員には出さない）', async () => {
    api.list.mockResolvedValue([LIVE]);
    useAuthStore.setState({ role: 'OPERATOR' });
    render(<CounterTodayPage />);
    await flush();
    expect(screen.getByTestId('counter-shift-LIVE')).toBeTruthy();
    expect(screen.queryByTestId('counter-shift-start-TEST')).toBeNull();
    cleanup();

    useAuthStore.setState({ role: 'ADMIN' });
    render(<CounterTodayPage />);
    await flush();
    expect(screen.getByTestId('counter-shift-start-TEST')).toBeTruthy();
  });
});

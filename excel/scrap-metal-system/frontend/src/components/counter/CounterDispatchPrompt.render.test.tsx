// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ list: vi.fn(), status: vi.fn() }));
vi.mock('../../api/counter', async (orig) => ({ ...await orig<typeof import('../../api/counter')>(),
  listCounterShifts: api.list, getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }) }));
vi.mock('../../api/counterTerminals', async (orig) => ({ ...await orig<typeof import('../../api/counterTerminals')>(),
  getOcrTerminalStatus: api.status }));
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CounterDispatchPrompt from './CounterDispatchPrompt';
import { ensureDispatchReady, refreshCounterDispatch, useCounterDeviceStore, __resetCounterDeviceDriverForTest } from '../../stores/useCounterDeviceStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

/** 枠は開単頁（Router の中）に出る。案内の「端末を登録する」は「今日の受付」へ */
const prompt = () => (
  <MemoryRouter initialEntries={['/new']}>
    <Routes>
      <Route path="/new" element={<CounterDispatchPrompt />} />
      <Route path="/settings/counter-today" element={<p>今日の受付の頁</p>} />
    </Routes>
  </MemoryRouter>
);

const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const a = { id: 'a', name: '1 台目', joinedAt: '2026-10-19T08:31:00', network: 'SAME' as const, registeredTerminalId: 'term-a', todayOnly: false, testMode: false };
const c = { id: 'c', name: '3 台目', joinedAt: '2026-10-19T10:15:00', network: 'OTHER' as const, registeredTerminalId: null, todayOnly: false, testMode: false };
const d = { id: 'd', name: '臨時：受付', joinedAt: '2026-10-19T10:40:00', network: 'SAME' as const, registeredTerminalId: null, todayOnly: true, testMode: false };

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  __resetCounterDeviceDriverForTest();
  api.list.mockReset().mockResolvedValue([]);
  api.status.mockReset();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('送る前の枠（大王 2026-10-19 草稿 v1 ③④）', () => {
  it('選んでいなければ「どの端末へ送りますか？」。選ぶまで送れない・別のネットワークは注意書き', async () => {
    useCounterDeviceStore.setState({ candidates: [a, c] });
    render(prompt());
    let result: string | null | undefined;
    act(() => { void ensureDispatchReady().then((r) => { result = r; }); });
    expect(screen.getByText('どの端末へ送りますか？')).toBeTruthy();
    const send = screen.getByRole('button', { name: 'この端末へ送る' }) as HTMLButtonElement;
    expect(send.disabled, '1 台も選んでいなければ押せない').toBe(true);
    expect(screen.getAllByText('新')).toHaveLength(2);
    expect(screen.getByText('同じネットワーク')).toBeTruthy();
    expect(screen.getAllByText('⚠ 別のネットワーク').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('radio', { name: /3 台目/ }));
    expect(screen.getByTestId('pc-dispatch-other-note')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /1 台目/ }));
    fireEvent.click(send);
    await flush();
    expect(result).toBe('a');
    expect(screen.queryByText('どの端末へ送りますか？')).toBeNull();
  });

  it('初めて送る平板（同じネットワーク）は青の確かめ。名前と時刻を言う', async () => {
    useCounterDeviceStore.setState({ candidates: [a], dispatch: { deviceId: 'a', testMode: false } });
    render(prompt());
    let result: string | null | undefined;
    act(() => { void ensureDispatchReady().then((r) => { result = r; }); });
    expect(screen.getByText('1 台目へ初めて送ります')).toBeTruthy();
    expect(screen.getByTestId('pc-dispatch-confirm').dataset.tone).toBe('same');
    fireEvent.click(screen.getByRole('button', { name: '1 台目へ送る' }));
    await flush();
    expect(result).toBe('a');
  });

  it('🔴 別のネットワークは黄色・重い文言・「確かめた」と言わせる。やめれば送らない', async () => {
    useCounterDeviceStore.setState({ candidates: [c], dispatch: { deviceId: 'c', testMode: false } });
    render(prompt());
    let result: string | null | undefined = 'unset';
    act(() => { void ensureDispatchReady().then((r) => { result = r; }); });
    expect(screen.getByText('⚠ 3 台目へ初めて送ります')).toBeTruthy();
    expect(screen.getByTestId('pc-dispatch-confirm').dataset.tone).toBe('other');
    expect(screen.getByRole('button', { name: '確かめた・3 台目へ送る' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    await flush();
    expect(result).toBeNull();
  });

  it('🔴 今日だけの端末は同じネットワークでも黄色の確かめ・「今日だけ」の札（草稿 v2）', async () => {
    useCounterDeviceStore.setState({ candidates: [d], dispatch: { deviceId: 'd', testMode: false } });
    render(prompt());
    act(() => { void ensureDispatchReady(); });
    expect(screen.getByTestId('pc-dispatch-confirm').dataset.tone).toBe('other');
    expect(screen.getByText(/「今日だけ」の端末です/)).toBeTruthy();
  });

  it('選ぶ枠では今日だけの端末に札を付けて黄色の行にする', async () => {
    useCounterDeviceStore.setState({ candidates: [a, d] });
    render(prompt());
    act(() => { void ensureDispatchReady(); });
    expect(screen.getByText('今日だけ')).toBeTruthy();
    const todayRow = screen.getByRole('radio', { name: /臨時：受付/ }).closest('label');
    expect(todayRow?.className).toContain('border-amber-500');
    expect(screen.getByRole('radio', { name: /1 台目/ }).closest('label')?.className).not.toContain('border-amber-500');
  });

  it('🔴 登録端末は端末の id で確かめ済みを覚える —— 翌日の行でも「新」も確かめも出さない', async () => {
    localStorage.setItem('counter_confirmed_devices', JSON.stringify(['term-a']));
    useCounterDeviceStore.setState({ candidates: [{ ...a, id: 'a-tomorrow' }],
      dispatch: { deviceId: 'a-tomorrow', testMode: false, terminalId: 'term-a' }, confirmed: ['term-a'] });
    render(prompt());
    let result: string | null | undefined;
    await act(async () => { result = await ensureDispatchReady(); });
    expect(result).toBe('a-tomorrow');
    expect(screen.queryByTestId('pc-dispatch-confirm')).toBeNull();
  });
});

describe('🔴 営業中なのにつながっている OCR 端末が 0 台 → 送らずに案内の枠（大王 2026-10-20 問答卡・D 窓 草稿 v2 ④⑥）', () => {
  const noTerminal = { live: true, registered: 0, connected: [], offline: [],
    code: { code: '482915', kind: 'REGISTER' as const, expiresAt: '2099-01-01T00:00:00' } };
  const liveWith = (devices: unknown[]) => [{ id: 'l', mode: 'LIVE', code: null, openedBy: 'x', openedAt: '2026-10-20T08:00:00', devices }];

  it('④ 送り先を覚えていても送らない。つなぎ方 3 段と今日のコード。閉じればやめる（null）', async () => {
    localStorage.setItem('counter_confirmed_devices', JSON.stringify(['term-a']));
    useCounterDeviceStore.setState({ liveOpen: true, terminalStatus: noTerminal, candidates: [a],
      dispatch: { deviceId: 'a', testMode: false, terminalId: 'term-a' }, confirmed: ['term-a'] });
    render(prompt());
    let result: string | null | undefined;
    let done = false;
    act(() => { void ensureDispatchReady().then((r) => { result = r; done = true; }); });
    await flush();
    expect(done, '確かめ済みの送り先でも素通りしない').toBe(false);
    const box = screen.getByTestId('pc-dispatch-none');
    expect(screen.getByRole('dialog').textContent).toContain('いま、つながっている OCR 端末がありません');
    expect(box.textContent).toContain('「この端末を登録する」');
    expect(screen.getByTestId('pc-ocr-code').textContent).toContain('482 915');
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    await flush();
    expect(result).toBeNull();
    expect(screen.queryByTestId('pc-dispatch-none')).toBeNull();
  });

  it('操作員: 3 段目は「今日だけ使う」・「登録済み端末を見る」で今日の受付へ', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    useCounterDeviceStore.setState({ liveOpen: true, candidates: [],
      terminalStatus: { ...noTerminal, code: { code: '135790', kind: 'TODAY', expiresAt: '2099-01-01T00:00:00' } } });
    render(prompt());
    act(() => { void ensureDispatchReady(); });
    await flush();
    const box = screen.getByTestId('pc-dispatch-none');
    expect(box.textContent).toContain('「今日だけ使う」');
    expect(box.textContent).not.toContain('「この端末を登録する」');
    fireEvent.click(screen.getByTestId('pc-dispatch-none-terminals'));
    expect(screen.getByText('今日の受付の頁')).toBeTruthy();
  });

  it('🔴 ⑥ 枠を出したままつながったら「○○がつながりました」に変わり、「OCR へ渡す」でその端末へ送る（既定にも覚える）', async () => {
    api.list.mockResolvedValue(liveWith([]));
    api.status.mockResolvedValue(noTerminal);
    render(prompt());
    await act(async () => { await refreshCounterDispatch(); });
    let result: string | null | undefined;
    act(() => { void ensureDispatchReady().then((r) => { result = r; }); });
    await flush();
    expect(screen.getByTestId('pc-dispatch-none')).toBeTruthy();

    api.list.mockResolvedValue(liveWith([{ id: 'a', name: '1 台目', joinedAt: '2026-10-20T08:31:00', network: 'SAME', registeredTerminalId: 'term-a', todayOnly: false }]));
    api.status.mockResolvedValue({ ...noTerminal, registered: 1, code: null, connected: [{ name: '1 台目', registeredTerminalId: 'term-a' }] });
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-dispatch-none')).toBeNull();
    expect(screen.getByTestId('pc-dispatch-connected')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('1 台目がつながりました');
    fireEvent.click(screen.getByRole('button', { name: 'OCR へ渡す' }));
    await flush();
    expect(result).toBe('a');
    expect(localStorage.getItem('counter_default_device_id')).toBe('a');
    expect(useCounterDeviceStore.getState().confirmed).toContain('term-a');
  });

  it('つながっている端末が 1 台でも居れば今までどおり（覚えた送り先へそのまま）', async () => {
    useCounterDeviceStore.setState({ liveOpen: true, candidates: [a],
      terminalStatus: { ...noTerminal, registered: 1, code: null, connected: [{ name: '1 台目', registeredTerminalId: 'term-a' }] },
      dispatch: { deviceId: 'a', testMode: false, terminalId: 'term-a' }, confirmed: ['term-a'] });
    render(prompt());
    let result: string | null | undefined;
    await act(async () => { result = await ensureDispatchReady(); });
    expect(result).toBe('a');
    expect(screen.queryByTestId('pc-dispatch-none')).toBeNull();
  });
});

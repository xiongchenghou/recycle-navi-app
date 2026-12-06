// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ open: vi.fn(), list: vi.fn(), status: vi.fn() }));
vi.mock('../../api/counter', async (orig) => ({ ...await orig<typeof import('../../api/counter')>(),
  openCounterShift: api.open, listCounterShifts: api.list, getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }) }));
vi.mock('../../api/counterTerminals', async (orig) => ({ ...await orig<typeof import('../../api/counterTerminals')>(),
  getOcrTerminalStatus: api.status }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CounterOpenBanner from './CounterOpenBanner';
import { JUST_CONNECTED_MS, refreshCounterDispatch, useCounterDeviceStore, __resetCounterDeviceDriverForTest } from '../../stores/useCounterDeviceStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { OcrTerminalStatus } from '../../api/counterTerminals';

/** 帯は開単頁（Router の中）に居る。「端末を登録する」は「今日の受付」へ */
const page = () => (
  <MemoryRouter initialEntries={['/new']}>
    <Routes>
      <Route path="/new" element={<CounterOpenBanner />} />
      <Route path="/settings/counter-today" element={<p>今日の受付の頁</p>} />
    </Routes>
  </MemoryRouter>
);
const live = [{ id: 'l', mode: 'LIVE', code: null, openedBy: 'x', openedAt: '2026-10-20T08:00:00', devices: [] }];
const status = (over: Partial<OcrTerminalStatus> = {}): OcrTerminalStatus =>
  ({ live: true, registered: 0, connected: [], offline: [], code: { code: '482915', kind: 'REGISTER', expiresAt: '2099-01-01T00:00:00' }, ...over });

const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  __resetCounterDeviceDriverForTest();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.open.mockReset();
  api.list.mockReset().mockResolvedValue([]);
  api.status.mockReset();
  toast.error.mockReset();
  useAuthStore.setState({ role: 'ADMIN' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** jsdom は寸法が全部 0 —— AnchoredOverlay は「錨が画面外」とみなして自分で閉じるので、胶囊に寸法を与えてから開く */
function openDetail() {
  screen.getByTestId('pc-ocr-banner').getBoundingClientRect = () =>
    ({ left: 600, top: 10, right: 1100, bottom: 50, width: 500, height: 40, x: 600, y: 10, toJSON: () => ({}) } as DOMRect);
  fireEvent.click(screen.getByTestId('pc-ocr-banner-detail-toggle'));
}

describe('開単頁の青い帯「営業開始」（大王 2026-10-19 草稿 v2 ③）', () => {
  it('🔴 開いているか判らない間・営業中は青を出さない。格は灰「OCR —」で同じ幅のまま残る（大王 11-03 問答卡 A）', () => {
    useCounterDeviceStore.setState({ liveOpen: null });
    const { rerender } = render(page());
    expect(screen.queryByTestId('pc-open-banner')).toBeNull();
    expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('idle');
    expect(screen.getByTestId('pc-ocr-slot').textContent).toBe('–OCR —');
    act(() => { useCounterDeviceStore.setState({ liveOpen: true }); });
    rerender(page());
    expect(screen.queryByTestId('pc-open-banner')).toBeNull();
    expect(screen.queryByTestId('pc-ocr-banner'), '端末の状況が判らない間は黄色も出さない').toBeNull();
    expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('idle');
  });

  it('🔴 格の外形はどの状態でも同じ（幅 220px・高さ 40px・外場の格と同じ字列）', async () => {
    const shapes = new Set<string>();
    const shape = (el: HTMLElement) => el.className.split(' ').filter((c) => /^(w-|h-|shrink|rounded|border$|text-\[|overflow)/.test(c)).sort().join(' ');
    useCounterDeviceStore.setState({ liveOpen: false });
    const { rerender } = render(page());
    shapes.add(shape(screen.getByTestId('pc-open-banner')));
    api.list.mockResolvedValue(live);
    api.status.mockResolvedValue(status());
    await act(async () => { await refreshCounterDispatch(); });
    rerender(page());
    shapes.add(shape(screen.getByTestId('pc-ocr-banner')));
    act(() => { useCounterDeviceStore.setState({ justConnected: '受付1' }); });
    api.status.mockResolvedValue(status({ registered: 1, code: null, connected: [{ name: '受付1', registeredTerminalId: 't1' }] }));
    act(() => { useCounterDeviceStore.setState({ terminalStatus: status({ registered: 1, code: null, connected: [{ name: '受付1', registeredTerminalId: 't1' }] }) }); });
    shapes.add(shape(screen.getByTestId('pc-ocr-banner-connected')));
    act(() => { useCounterDeviceStore.setState({ justConnected: null }); });
    shapes.add(shape(screen.getByTestId('pc-ocr-slot')));
    expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('ok');
    expect([...shapes]).toEqual(['border h-10 overflow-hidden rounded-full shrink-0 text-[13px] w-[var(--order-status-cell-w,220px)]']);
  });

  it('営業前は出す。押せば確認なしで営業を開始し、帯は消える', async () => {
    useCounterDeviceStore.setState({ liveOpen: false });
    api.open.mockImplementation(async () => {
      // 開いた後の読み直しは営業の回を返す（帯が戻らない）
      api.list.mockResolvedValue([{ id: 'l', mode: 'LIVE', devices: [] }]);
      return { id: 'l', mode: 'LIVE' };
    });
    render(page());
    // 標籤行の胶囊（/evolve OCR 受付 v1 B1）: 字は見出しと釦だけ・説明は鼠标提示
    expect(screen.getByTestId('pc-open-banner').textContent).toBe('OCR 未開始営業開始');
    expect(screen.getByTestId('pc-open-banner').getAttribute('aria-label')).toBe('まだ営業を開始していません。');
    expect(screen.getByTestId('pc-open-banner').title).toBe('開始すると、登録済みの端末が使えるようになります。');
    fireEvent.click(screen.getByTestId('pc-open-banner-start'));
    await flush();
    expect(api.open).toHaveBeenCalledWith('LIVE');
    expect(screen.queryByTestId('pc-open-banner')).toBeNull();
    expect(useCounterDeviceStore.getState().liveOpen).toBe(true);
  });

  it('開始できなければ帯は残して理由を出す', async () => {
    useCounterDeviceStore.setState({ liveOpen: false });
    api.open.mockRejectedValue(new Error('down'));
    render(page());
    fireEvent.click(screen.getByTestId('pc-open-banner-start'));
    await flush();
    expect(toast.error).toHaveBeenCalledWith('操作できませんでした');
    expect(screen.getByTestId('pc-open-banner')).toBeTruthy();
  });
});

describe('🔴 営業中なのに使える OCR 端末が無い → 黄色の帯＋今日のコード（大王 2026-10-20 問答卡・D 窓 草稿 v2 ②③⑤）', () => {
  it('② 登録 0 台（管理者）: 黄色・登録 0 台・今日のコード（3 桁ずつ）・「端末を登録する」→ 今日の受付。閉じる釦は無い', async () => {
    api.list.mockResolvedValue(live);
    api.status.mockResolvedValue(status());
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    const banner = screen.getByTestId('pc-ocr-banner');
    expect(banner.dataset.state).toBe('none');
    expect(banner.textContent).toBe('！OCR 0 台482 915▾');
    expect(banner.getAttribute('aria-label')).toBe('営業中です。使える OCR 端末がありません');
    expect(screen.getByTestId('pc-ocr-code').textContent).toBe('482 915');
    expect(screen.getByTestId('pc-ocr-code').title).toBe('10 分ごとに新しくなります');
    // 説明（直し方）は胶囊の字を押すと浮き層で開く —— 情報は減らさない
    expect(screen.queryByTestId('pc-ocr-banner-body')).toBeNull();
    expect(screen.queryByRole('button', { name: '端末を登録する' }), '端末の釦は格ではなく浮き層').toBeNull();
    openDetail();
    expect(screen.getByText('営業中です。使える OCR 端末がありません（登録 0 台）')).toBeTruthy();
    expect(screen.getByTestId('pc-ocr-banner-body').textContent).toContain('開単・印刷はこのまま続けられます');
    expect(screen.getByTestId('pc-ocr-code-detail').textContent).toContain('10 分ごとに新しくなります');
    expect(screen.queryByRole('button', { name: /閉じる|×/ }), '手で閉じられない').toBeNull();
    expect(screen.queryByTestId('pc-open-banner'), '青い帯は出ない').toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '端末を登録する' }));
    expect(screen.getByText('今日の受付の頁')).toBeTruthy();
  });

  it('② 操作員は「登録済み端末を見る」（登録は管理者だけ）。コードは今日だけのコード', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    api.list.mockResolvedValue(live);
    api.status.mockResolvedValue(status({ code: { code: '135790', kind: 'TODAY', expiresAt: '2099-01-01T00:00:00' } }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    openDetail();
    expect(screen.queryByRole('button', { name: '端末を登録する' })).toBeNull();
    expect(screen.getByRole('button', { name: '登録済み端末を見る' })).toBeTruthy();
    expect(screen.getByTestId('pc-ocr-code').dataset.kind).toBe('TODAY');
    expect(screen.getByTestId('pc-ocr-code').textContent).toContain('135 790');
  });

  it('③ 登録はあるがつながっていない: 名前と最後の接続・直し方・「登録済み端末を見る」（管理者でも）', async () => {
    // 「今日」かどうかは画面の時計で決まる。CI は UTC なので JST の朝は前日に見える —— 時計だけ固定する（timer は本物のまま）
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 20, 10, 0));
    try {
      api.list.mockResolvedValue(live);
      api.status.mockResolvedValue(status({ registered: 2,
        offline: [{ name: 'OCR iPad（受付）', lastSeenAt: '2026-10-19T18:02:00' }, { name: '予備', lastSeenAt: null }] }));
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      const banner = screen.getByTestId('pc-ocr-banner');
      expect(banner.dataset.state).toBe('off');
      expect(banner.textContent).toContain('OCR 未接続');
      expect(banner.getAttribute('aria-label')).toBe('営業中です。OCR 端末がつながっていません');
      openDetail();
      expect(screen.getByTestId('pc-ocr-banner-body').textContent)
        .toBe('OCR iPad（受付） ほか 1 台・最後の接続 10/19 18:02 — 電源と Wi-Fi を確かめ、OCR の画面を開き直してください。');
      expect(screen.getByRole('button', { name: '登録済み端末を見る' })).toBeTruthy();
      expect(screen.getByTestId('pc-ocr-code')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('🔴 テスト開始中は黄にしない（テストは自分のコードを持つ）。灰「OCR テスト中」', async () => {
    api.list.mockResolvedValue([...live, { id: 't', mode: 'TEST', code: '111111', openedBy: 'x', openedAt: '2026-10-20T08:00:00', devices: [] }]);
    api.status.mockResolvedValue(status());
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-ocr-banner')).toBeNull();
    expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('test');
    expect(screen.getByTestId('pc-ocr-slot').textContent).toBe('–OCR テスト中');
  });

  it('営業前は状況を訊かない（コードを出させない）', async () => {
    api.list.mockResolvedValue([]);
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(api.status).not.toHaveBeenCalled();
    expect(screen.getByTestId('pc-open-banner')).toBeTruthy();
  });

  it('🔴 ⑤ つながったら緑「○○がつながりました」を 5 秒出して消える。また切れたら黄色に戻る', async () => {
    vi.useFakeTimers();
    try {
      api.list.mockResolvedValue(live);
      api.status.mockResolvedValue(status());
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.getByTestId('pc-ocr-banner')).toBeTruthy();

      api.status.mockResolvedValue(status({ registered: 1, code: null,
        connected: [{ name: 'OCR iPad（受付）', registeredTerminalId: 't1' }] }));
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.queryByTestId('pc-ocr-banner')).toBeNull();
      expect(screen.getByTestId('pc-ocr-banner-connected').textContent).toBe('✓OCR iPad（受付） 接続');
      expect(screen.getByTestId('pc-ocr-banner-connected').title).toBe('OCR iPad（受付）がつながりました。OCR へ渡せます');

      act(() => { vi.advanceTimersByTime(JUST_CONNECTED_MS); });
      expect(screen.queryByTestId('pc-ocr-banner-connected')).toBeNull();
      expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('ok');
      expect(screen.getByTestId('pc-ocr-slot').textContent).toBe('✓OCR');
      expect(screen.getByTestId('pc-ocr-slot').title).toBe('OCR iPad（受付）');

      // 平常（つながったまま）の問いでは緑を出し直さない
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.queryByTestId('pc-ocr-banner-connected')).toBeNull();

      api.status.mockResolvedValue(status({ registered: 1, offline: [{ name: 'OCR iPad（受付）', lastSeenAt: null }] }));
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.getByTestId('pc-ocr-banner').dataset.state).toBe('off');
      openDetail();
      expect(screen.getByTestId('pc-ocr-banner-body').textContent).toContain('まだ一度もつながっていません');
    } finally {
      vi.useRealTimers();
    }
  });

  it('最初からつながっていれば緑も出さない（開いた瞬間に「つながりました」と言わない）', async () => {
    api.list.mockResolvedValue(live);
    api.status.mockResolvedValue(status({ registered: 1, code: null, connected: [{ name: '受付1', registeredTerminalId: 't1' }] }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-ocr-banner')).toBeNull();
    expect(screen.queryByTestId('pc-ocr-banner-connected')).toBeNull();
    expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('ok');
  });

  it('状況が読めなければ黄色を出さない（判らないことで急かさない）', async () => {
    api.list.mockResolvedValue(live);
    api.status.mockRejectedValue(new Error('down'));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-ocr-banner')).toBeNull();
    expect(screen.getByTestId('pc-ocr-slot').dataset.state).toBe('idle');
    expect(useCounterDeviceStore.getState().terminalStatus).toBeNull();
  });
});

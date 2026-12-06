// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ list: vi.fn(), ocr: vi.fn(), field: vi.fn(), dismiss: vi.fn() }));
vi.mock('../../api/counter', async (orig) => ({ ...await orig<typeof import('../../api/counter')>(),
  listCounterShifts: api.list, getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }) }));
vi.mock('../../api/counterTerminals', async (orig) => ({ ...await orig<typeof import('../../api/counterTerminals')>(),
  getOcrTerminalStatus: api.ocr, getFieldTerminalStatus: api.field, dismissFieldBanner: api.dismiss }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CounterOpenBanner from './CounterOpenBanner';
import FieldTerminalBanner from './FieldTerminalBanner';
import { refreshCounterDispatch, __resetCounterDeviceDriverForTest } from '../../stores/useCounterDeviceStore';
import { FIELD_JUST_CONNECTED_MS, useFieldTerminalBannerStore } from '../../stores/useFieldTerminalBannerStore';
import { useFieldFeatureStore } from '../../stores/useFieldFeatureStore';
import { useFieldOrderLinkStore } from '../../stores/useFieldOrderLinkStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { FieldTerminalStatus, OcrTerminalStatus } from '../../api/counterTerminals';

/** 開単頁と同じく OCR の帯の下に外場の帯 */
const page = () => (
  <MemoryRouter initialEntries={['/new']}>
    <Routes>
      <Route path="/new" element={<div data-testid="top"><CounterOpenBanner /><FieldTerminalBanner /></div>} />
      <Route path="/settings/counter-today" element={<p>今日の受付の頁</p>} />
    </Routes>
  </MemoryRouter>
);
const live = [{ id: 'l', mode: 'LIVE', code: null, openedBy: 'x', openedAt: '2026-10-20T08:00:00', devices: [] }];
const ocr = (over: Partial<OcrTerminalStatus> = {}): OcrTerminalStatus =>
  ({ live: true, registered: 1, connected: [{ name: '受付1', registeredTerminalId: 'o1' }], offline: [], code: null, ...over });
const field = (over: Partial<FieldTerminalStatus> = {}): FieldTerminalStatus =>
  ({ enabled: true, live: true, registered: 0, connected: [], offline: [], dismissed: null,
    code: { code: '246810', kind: 'REGISTER', expiresAt: '2099-01-01T00:00:00' }, ...over });

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  __resetCounterDeviceDriverForTest();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFieldFeatureStore.setState({ status: 'on', key: 'u' });
  api.list.mockReset().mockResolvedValue(live);
  api.ocr.mockReset().mockResolvedValue(ocr());
  api.field.mockReset().mockResolvedValue(field());
  api.dismiss.mockReset();
  toast.error.mockReset();
  useAuthStore.setState({ role: 'ADMIN' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useFieldFeatureStore.getState().reset(); useFieldOrderLinkStore.setState({ status: 'off', retry: () => {} }); });

/** jsdom は寸法が全部 0 —— AnchoredOverlay は「錨が画面外」とみなして自分で閉じるので、胶囊に寸法を与えてから開く（OCR の胶囊の試験と同じ） */
function openDetail() {
  screen.getByTestId('pc-field-banner').getBoundingClientRect = () =>
    ({ left: 600, top: 10, right: 1020, bottom: 50, width: 420, height: 40, x: 600, y: 10, toJSON: () => ({}) } as DOMRect);
  fireEvent.click(screen.getByTestId('pc-field-banner-detail-toggle'));
}

describe('🔴 開単頁の外場の帯（大王 2026-10-20 点頭・D 窓 草稿 v1 ①〜④）', () => {
  it('① 登録 0 台（管理者）: 黄色・登録 0 台・外場の今日のコード・「端末を登録する」→ 今日の受付・点線「今日は外場を使わない」。× は無い', async () => {
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    const banner = screen.getByTestId('pc-field-banner');
    expect(banner.dataset.state).toBe('none');
    expect(banner.textContent).toContain('外場 0 台');
    expect(banner.className, '交易条の格＝幅は窓の幅だけ・高さ 40px 固定（裁定 111・大王 11-05）').toContain('h-10 w-[var(--order-status-cell-w,220px)]');
    expect(screen.getByTestId('pc-field-code').textContent).toBe('246 810');
    expect(screen.queryByTestId('pc-field-banner-body'), '説明は押すまで畳んである').toBeNull();
    openDetail();
    expect(screen.getByTestId('pc-field-banner-body').parentElement?.textContent).toContain('営業中です。使える外場端末がありません（登録 0 台）');
    expect(screen.getByTestId('pc-field-banner-body').textContent)
      .toBe('外場 iPad の画面で右のコードを入れると使えます。外場の単が届かないだけで、開単・印刷はこのまま続けられます。');
    expect(screen.getByTestId('pc-field-code-detail').textContent).toContain('外場 今日のコード');
    expect(screen.getByTestId('pc-field-code-detail').textContent).toContain('246 810');
    expect(screen.getByTestId('pc-field-code-detail').textContent).toContain('10 分ごとに新しくなります');
    expect(screen.getByTestId('pc-field-banner-dismiss').textContent).toBe('今日は外場を使わない');
    expect(screen.queryByRole('button', { name: /閉じる|×/ }), '手で閉じられない').toBeNull();
    expect(screen.queryByTestId('pc-ocr-banner'), 'OCR はつながっている —— 外場の帯だけ').toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '端末を登録する' }));
    expect(screen.getByText('今日の受付の頁')).toBeTruthy();
  });

  it('① 操作員は「登録済み端末を見る」・今日だけのコード', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    api.field.mockResolvedValue(field({ code: { code: '135790', kind: 'TODAY', expiresAt: '2099-01-01T00:00:00' } }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.getByTestId('pc-field-code').dataset.kind).toBe('TODAY');
    openDetail();
    expect(screen.queryByRole('button', { name: '端末を登録する' })).toBeNull();
    expect(screen.getByRole('button', { name: '登録済み端末を見る' })).toBeTruthy();
  });

  it('② 登録はあるがつながっていない: 「外場 DT3・最後の接続 昨日 17:40 — 電源と Wi-Fi…ホームのアイコンから開き直して」・コード・「登録済み端末を見る」（管理者でも）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 20, 10, 0));
    try {
      api.field.mockResolvedValue(field({ registered: 1, offline: [{ name: '外場 DT3', lastSeenAt: '2026-10-19T17:40:00' }] }));
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      const banner = screen.getByTestId('pc-field-banner');
      expect(banner.dataset.state).toBe('off');
      expect(banner.textContent).toContain('外場 未接続');
      openDetail();
      expect(screen.getByTestId('pc-field-banner-body').parentElement?.textContent).toContain('営業中です。外場端末がつながっていません');
      expect(screen.getByTestId('pc-field-banner-body').textContent)
        .toBe('外場 DT3・最後の接続 昨日 17:40 — 電源と Wi-Fi を確かめ、外場の画面をホームのアイコンから開き直してください。');
      expect(screen.getByRole('button', { name: '登録済み端末を見る' })).toBeTruthy();
      expect(screen.getByTestId('pc-field-code')).toBeTruthy();
      expect(screen.getByTestId('pc-field-banner-dismiss')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('③ OCR と外場が両方無ければ胶囊 2 つ・OCR が左', async () => {
    api.ocr.mockResolvedValue(ocr({ registered: 0, connected: [], code: { code: '482915', kind: 'REGISTER', expiresAt: '2099-01-01T00:00:00' } }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    const bars = Array.from(screen.getByTestId('top').children).map((e) => (e as HTMLElement).dataset.testid);
    // OCR の格は状態で testid が替わる（異常 pc-ocr-banner・平常 pc-ocr-slot 等・1.1 の格）—— 並び（OCR が左・外場が右・2 つだけ）を見る
    expect(bars.map((b) => b?.replace(/^pc-(ocr|field)-.*$/, '$1'))).toEqual(['ocr', 'field']);
    expect(bars[1]).toBe('pc-field-banner');
    expect(screen.getByTestId('pc-ocr-code').textContent).toContain('482 915');
    expect(screen.getByTestId('pc-field-code').textContent).toContain('246 810');
  });

  it('🔴「今日は外場を使わない」: 後端に記録させて帯を畳む。その後に外場がつながれば緑を出す', async () => {
    vi.useFakeTimers();
    try {
      api.dismiss.mockResolvedValue(field({ code: null, dismissed: { by: 'admin', at: '2026-10-20T10:00:00' } }));
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      openDetail();
      await act(async () => { fireEvent.click(screen.getByTestId('pc-field-banner-dismiss')); });
      expect(api.dismiss).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('pc-field-banner')).toBeNull();
      expect(screen.getByTestId('pc-field-slot').dataset.state, '格は残して灰で「今日は使わない」').toBe('dismissed');

      // 次の輪詢も畳んだまま
      api.field.mockResolvedValue(field({ code: null, dismissed: { by: 'admin', at: '2026-10-20T10:00:00' } }));
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.queryByTestId('pc-field-banner')).toBeNull();
      expect(screen.queryByTestId('pc-field-banner-connected')).toBeNull();

      api.field.mockResolvedValue(field({ registered: 1, code: null, connected: [{ name: '外場 DT3', registeredTerminalId: 'f1' }],
        dismissed: { by: 'admin', at: '2026-10-20T10:00:00' } }));
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.getByTestId('pc-field-banner-connected').textContent).toBe('✓外場 DT3 接続');
      expect(screen.getByTestId('pc-field-banner-connected').title).toBe('外場 DT3 がつながりました。外場の単が届きます（5 秒で消えます）');
      act(() => { vi.advanceTimersByTime(FIELD_JUST_CONNECTED_MS); });
      expect(screen.queryByTestId('pc-field-banner-connected')).toBeNull();
      expect(screen.getByTestId('pc-field-slot').dataset.state, '緑の後は同じ格で平常の「✓ 外場」').toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });

  it('「今日は外場を使わない」が通らなければ帯を残して理由を出す', async () => {
    api.dismiss.mockRejectedValue(new Error('down'));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    openDetail();
    await act(async () => { fireEvent.click(screen.getByTestId('pc-field-banner-dismiss')); });
    expect(toast.error).toHaveBeenCalledWith('操作できませんでした');
    expect(screen.getByTestId('pc-field-banner')).toBeTruthy();
  });

  it('🔴 ④ つながったら緑を 5 秒・その後また切れたら ② に戻る。平常の問いでは緑を出し直さない', async () => {
    vi.useFakeTimers();
    try {
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.getByTestId('pc-field-banner')).toBeTruthy();
      api.field.mockResolvedValue(field({ registered: 1, code: null, connected: [{ name: '外場 DT3', registeredTerminalId: 'f1' }] }));
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.queryByTestId('pc-field-banner')).toBeNull();
      expect(screen.getByTestId('pc-field-banner-connected')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(FIELD_JUST_CONNECTED_MS); });
      expect(screen.queryByTestId('pc-field-banner-connected')).toBeNull();
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.queryByTestId('pc-field-banner-connected')).toBeNull();

      api.field.mockResolvedValue(field({ registered: 1, offline: [{ name: '外場 DT3', lastSeenAt: null }] }));
      await act(async () => { await refreshCounterDispatch(); });
      expect(screen.getByTestId('pc-field-banner').dataset.state).toBe('off');
    } finally {
      vi.useRealTimers();
    }
  });

  it('最初からつながっていれば緑も出さない', async () => {
    api.field.mockResolvedValue(field({ registered: 1, code: null, connected: [{ name: '外場 DT3', registeredTerminalId: 'f1' }] }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-field-banner')).toBeNull();
    expect(screen.queryByTestId('pc-field-banner-connected')).toBeNull();
    expect(screen.getByTestId('pc-field-slot').dataset.state).toBe('ok');
    expect(screen.getByTestId('pc-field-slot').textContent).toBe('✓外場');
  });

  it('🔴 外場の開関が閉じている（未実測も）なら訊かない・出さない', async () => {
    for (const status of ['off', 'unknown'] as const) {
      useFieldFeatureStore.setState({ status });
      api.field.mockClear();
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      expect(api.field).not.toHaveBeenCalled();
      expect(screen.queryByTestId('pc-field-banner')).toBeNull();
      if (status === 'off') expect(screen.queryByTestId('pc-field-slot'), '外場を使わない店は格も取らない').toBeNull();
      cleanup();
    }
  });

  it('後端が開関 off と答えたら出さない', async () => {
    api.field.mockResolvedValue(field({ enabled: false, live: false, code: null }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-field-banner')).toBeNull();
    expect(screen.queryByTestId('pc-field-slot')).toBeNull();
  });

  // 10-30（大王・Codex #1207）から状況そのものは訊く —— 外場の班は OCR と別に開くので「外場へ回す」の可否に要る。帯は出さない
  it('🔴 テスト開始中・営業前は帯を出さない（状況は「外場へ回す」のために訊く）', async () => {
    api.list.mockResolvedValue([...live, { id: 't', mode: 'TEST', code: '111111', openedBy: 'x', openedAt: '2026-10-20T08:00:00', devices: [] }]);
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-field-banner')).toBeNull();
    expect(screen.getByTestId('pc-field-slot').dataset.state, '格は同じ幅で灰').toBe('idle');
    expect(useFieldTerminalBannerStore.getState().fieldStatus).toBeNull();
    cleanup();

    api.list.mockResolvedValue([]);
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-field-banner')).toBeNull();
    expect(useFieldTerminalBannerStore.getState().fieldStatus).toBeNull();
  });

  // A 審（#1293）: テスト中に店に外場端末がつながっていても、格は「✓ 外場」にしない —— 「営業の外場が使える」と読めてしまう
  it('🔴 テスト開始中は外場端末がつながっていても格は灰（「✓ 外場」を出さない）', async () => {
    api.list.mockResolvedValue([...live, { id: 't', mode: 'TEST', code: '111111', openedBy: 'x', openedAt: '2026-10-20T08:00:00', devices: [] }]);
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    act(() => { useFieldTerminalBannerStore.setState({ fieldStatus: field({ registered: 1, connected: [{ name: '外場1', registeredTerminalId: 'f1' }], code: null }) }); });
    const slot = screen.getByTestId('pc-field-slot');
    expect(slot.dataset.state).toBe('idle');
    expect(slot.textContent).not.toContain('✓');
    expect(slot.textContent).toContain('外場 —');
  });

  it('状況が読めなければ出さない', async () => {
    api.field.mockRejectedValue(new Error('down'));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.queryByTestId('pc-field-banner')).toBeNull();
    expect(useFieldTerminalBannerStore.getState().fieldStatus).toBeNull();
  });
});

describe('🔴 格の外寸はどの状態でも同じ（大王 11-03 問答卡 A・裁定 111）', () => {
  it('黄（0 台・未接続）・緑の 5 秒・平常・灰はどれも幅 220px・高さ 40px', async () => {
    vi.useFakeTimers();
    try {
      const seen: string[] = [];
      const take = () => {
        const el = screen.queryByTestId('pc-field-banner') ?? screen.queryByTestId('pc-field-banner-connected') ?? screen.getByTestId('pc-field-slot');
        expect(el.className).toContain('h-10 w-[var(--order-status-cell-w,220px)] shrink-0');
        seen.push(el.dataset.state ?? el.dataset.testid ?? '');
      };
      render(page());
      await act(async () => { await refreshCounterDispatch(); });
      take();
      api.field.mockResolvedValue(field({ registered: 1, offline: [{ name: '外場 DT3', lastSeenAt: null }] }));
      await act(async () => { await refreshCounterDispatch(); });
      take();
      api.field.mockResolvedValue(field({ registered: 1, code: null, connected: [{ name: '外場 DT3', registeredTerminalId: 'f1' }] }));
      await act(async () => { await refreshCounterDispatch(); });
      take();
      act(() => { vi.advanceTimersByTime(FIELD_JUST_CONNECTED_MS); });
      take();
      expect(seen).toEqual(['none', 'off', 'pc-field-banner-connected', 'ok']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('🔴 外場同期の切れも同じ格の中（以前は右に別の胶囊で標籤を縮めた・1920 幅 360→328px 実測）', () => {
  it('つながっている格が同じ外寸のまま橙「外場同期 切れ・再試行」へ替わり、押せば再試行', async () => {
    const retry = vi.fn();
    api.field.mockResolvedValue(field({ registered: 1, code: null, connected: [{ name: '外場 DT3', registeredTerminalId: 'f1' }] }));
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.getByTestId('pc-field-slot').dataset.state).toBe('ok');
    act(() => { useFieldOrderLinkStore.setState({ status: 'error', retry }); });
    expect(screen.queryByTestId('pc-field-slot')).toBeNull();
    const hint = screen.getByRole('button', { name: '外場同期：未接続（クリックで再試行）' });
    expect(hint.textContent).toBe('↻外場同期 切れ・再試行');
    expect(hint.className).toContain('h-10 w-[var(--order-status-cell-w,220px)] shrink-0');
    expect(hint.className, '右下に浮かせない（D 対照 10-14）').not.toMatch(/\bfixed\b/);
    fireEvent.click(hint);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('端末が無い黄の間は黄のまま、浮き層に再試行の釦', async () => {
    const retry = vi.fn();
    useFieldOrderLinkStore.setState({ status: 'error', retry });
    render(page());
    await act(async () => { await refreshCounterDispatch(); });
    expect(screen.getByTestId('pc-field-banner').dataset.state).toBe('none');
    openDetail();
    fireEvent.click(screen.getByRole('button', { name: '外場同期：未接続（クリックで再試行）' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('🔴 置き場は標籤行の右（2.0 11-03・裁定 111）', () => {
  const newSlip = import.meta.glob('../../pages/NewSlip.tsx', { query: '?raw', import: 'default', eager: true })['../../pages/NewSlip.tsx'] as string;
  it('開単頁は外場の胶囊を TabBar の rowNotice に OCR の胶囊のすぐ右で置き、頁の上の帯としては置かない', () => {
    expect(newSlip).toContain('rowNotice={<><CounterOpenBanner /><FieldTerminalBanner /></>}');
    expect(newSlip, '同期切れの別の胶囊を標籤行へ足し直さない').not.toContain('data-field-link-hint');
    expect(newSlip.match(/<FieldTerminalBanner \/>/g), '頁の上に帯として残っていない').toHaveLength(1);
  });
});

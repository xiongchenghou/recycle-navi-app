// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * ③ iPad 10 分の無操作で待機へ戻し、画面の個人資料を消す（/evolve OCR 受付 v1・裁定 181）。
 * 頁そのものを描いて、時計を進めて確かめる —— 純関数だけでは「effect が本当に片付けるか」
 * 「輪詢が同じ受付を拾い直さないか」「スロット中は数えないか」は見えない。
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), cancel: vi.fn(), slot: { show: false } }));
vi.mock('../api/counterAgent', async (original) => ({
  ...await original<object>(),
  getCounterCredential: () => 'synthetic-device-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: vi.fn().mockResolvedValue({}), saveCounterDeclared: vi.fn().mockResolvedValue({}), cancelCounterSessionFromDevice: api.cancel,
}));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成会社' } }) }));
vi.mock('../hooks/useCounterWaitSlot', () => ({
  useCounterWaitSlot: () => (api.slot.show ? { show: true, initial: null, draw: null, hide: vi.fn() } : { show: false }),
}));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceSecondary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceActions: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div>operator</div>, DetailsFace: () => <div>details</div>,
  SignatureFace: () => <div>signature</div>, RegistrationKindFace: () => <div>registration</div>,
  ProfileFace: ({ name }: { name: string }) => <div data-testid="profile-face">{name}</div>,
}));
import CounterTabletPage from './CounterTabletPage';

const session = { id: 'synthetic-idle', plateNo: '5687', step: 'PROFILE', status: 'IN_PROGRESS', displayJson: '{}' };
const empty = { companies: [], selection: null, declared: null, displayJson: '{}' };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  api.slot.show = false;
  // 後端ではまだ生きている —— 片付けた後も輪詢は同じ受付を返し続ける
  api.poll.mockReset().mockResolvedValue({ session });
  api.current.mockReset().mockImplementation(() => new Promise(() => {}));
  api.get.mockReset().mockResolvedValue(empty);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(), enumerateDevices: vi.fn().mockResolvedValue([]), addEventListener: vi.fn(), removeEventListener: vi.fn() } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 1_000) {
    await act(async () => { vi.advanceTimersByTime(1_000); });
  }
}

describe('③ 10 分の無操作で待機へ（裁定 181）', () => {
  it('3 分で覆い、10 分で画面を片付ける・同じ受付が戻ってきても出さない・取消は呼ばない', async () => {
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('scan-face')).toBeTruthy();
    await advance(3 * 60_000 + 5_000);
    expect(screen.getByTestId('counter-veil')).toBeTruthy();
    expect(screen.getByTestId('scan-face')).toBeTruthy();   // 3 分は覆うだけ（消さない・62-1）

    await advance(7 * 60_000);
    expect(screen.queryByTestId('scan-face')).toBeNull();
    expect(screen.queryByTestId('counter-veil')).toBeNull();
    const polledAfterClear = api.poll.mock.calls.length;

    await advance(12_000);
    expect(api.poll.mock.calls.length).toBeGreaterThan(polledAfterClear);   // 聞き直してはいる
    expect(screen.queryByTestId('scan-face')).toBeNull();               // が、同じ受付は拾わない
    expect(api.cancel).not.toHaveBeenCalled();
  }, 30_000);

  it('PC が新しい受付を送れば出る', async () => {
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('scan-face')).toBeTruthy();
    // ちょうど 10 分だと、計測の interval が張られる前に 1 拍進んだ便だけ 599 拍で落ちる（CI で実測）。上の試験と同じく 5 秒の余裕を持たせる
    await advance(10 * 60_000 + 5_000);
    expect(screen.queryByTestId('scan-face')).toBeNull();
    api.poll.mockResolvedValue({ session: { ...session, id: 'synthetic-restarted' } });
    await advance(12_000);
    expect(await screen.findByTestId('scan-face')).toBeTruthy();
  }, 30_000);

  it('明細待ちのスロットが画面に在る間は数えない', async () => {
    api.slot.show = true;
    // 機台は明細の段だけに出る（全屏の機台・大王 2026-11-07）。明細は未着のまま
    api.poll.mockResolvedValue({ session: { ...session, step: 'DETAILS' } });
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('counter-slot-stage')).toBeTruthy();
    await advance(11 * 60_000);
    expect(screen.getByTestId('counter-slot-stage')).toBeTruthy();
    expect(screen.queryByTestId('counter-veil')).toBeNull();
  }, 30_000);
});

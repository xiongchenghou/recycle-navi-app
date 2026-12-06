// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 精修 v2 ⑦（大王 11-03）を<b>頁の層</b>で固定する（A 意見 #1301 ①）。部品だけ描くと、頁が
 * 断線と「段が読めない」のどちらへ `retrying` を渡したか、待機に社名と点を出したかが見えない。
 * 🔴 いちばん大事なのは「段が読めない面は『自動でつなぎ直しています』と言わない」—— つなぎ直していないのに言えば嘘になる。
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn() }));
vi.mock('../api/counterAgent', async (original) => ({
  ...await original<object>(),
  getCounterCredential: () => 'synthetic-device-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: vi.fn().mockResolvedValue({}), saveCounterDeclared: vi.fn().mockResolvedValue({}), cancelCounterSessionFromDevice: vi.fn(),
}));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成会社' } }) }));
vi.mock('../hooks/useCounterWaitSlot', () => ({ useCounterWaitSlot: () => ({ show: false }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceSecondary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceActions: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div>operator</div>, DetailsFace: () => <div>details</div>,
  SignatureFace: () => <div>signature</div>, RegistrationKindFace: () => <div>registration</div>,
  ProfileFace: () => <div data-testid="profile-face" />,
}));
import CounterTabletPage from './CounterTabletPage';

const hang = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  api.current.mockReset().mockImplementation(hang);
  api.get.mockReset().mockResolvedValue({ companies: [], selection: null, declared: null, displayJson: '{}' });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(), enumerateDevices: vi.fn().mockResolvedValue([]), addEventListener: vi.fn(), removeEventListener: vi.fn() } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 500) {
    await act(async () => { vi.advanceTimersByTime(500); });
  }
}

describe('精修 v2 ⑦ 頁の層', () => {
  it('待機: 社名 → 大字 → 点 3 つ（「いらっしゃいませ」は無い）', async () => {
    api.poll.mockReset().mockImplementation(hang);
    render(<CounterTabletPage />);
    expect((await screen.findByTestId('counter-idle-company')).textContent).toBe('合成会社');
    expect(screen.getByTestId('counter-idle-dots').querySelectorAll('i')).toHaveLength(3);
    expect(document.body.textContent).not.toMatch(/いらっしゃいませ/);
  });

  it('断線（輪詢が 3 回続けて失敗）: 「自動でつなぎ直しています」を言う', async () => {
    api.poll.mockReset().mockRejectedValue(new Error('synthetic network down'));
    render(<CounterTabletPage />);
    await advance(6_000);
    expect(screen.getByTestId('counter-offline-face')).toBeTruthy();
    expect(screen.getByTestId('counter-offline-retrying')).toBeTruthy();
    expect(screen.queryByTestId('counter-unknown-step')).toBeNull();
  });

  it('🔴 段が読めない受付: 同じ版面だが「自動でつなぎ直しています」は言わない', async () => {
    api.poll.mockReset().mockResolvedValueOnce({ session: { id: 'synthetic-unknown', plateNo: '5687', step: 'SYNTHETIC_UNKNOWN', status: 'IN_PROGRESS', displayJson: '{}' } })
      .mockImplementation(hang);
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('counter-unknown-step')).toBeTruthy();
    expect(screen.getByTestId('counter-offline-face')).toBeTruthy();
    expect(screen.queryByTestId('counter-offline-retrying')).toBeNull();
  });
});

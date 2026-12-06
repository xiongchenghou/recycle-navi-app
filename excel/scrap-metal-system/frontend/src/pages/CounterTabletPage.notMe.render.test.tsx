// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * A2（/evolve OCR 受付 v1・#1276 の A 意見で約束した頁の試験）: 「私ではありません」が届かなかったのに
 * 「ありがとう」を出さない。送れなかったら「送れませんでした」・裏で送り続け、届いたらいつものお礼へ。
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), reject: vi.fn() }));
vi.mock('../api/counterAgent', async (original) => ({
  ...await original<object>(),
  getCounterCredential: () => 'synthetic-device-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: vi.fn().mockResolvedValue({}), saveCounterDeclared: vi.fn().mockResolvedValue({}), rejectCounterSession: api.reject,
}));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成会社' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceActions: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div>operator</div>, DetailsFace: () => <div>details</div>,
  SignatureFace: () => <div>signature</div>, RegistrationKindFace: () => <div>registration</div>, ProfileFace: () => <div data-testid="profile-face" />,
  FaceLayout: ({ children, title, main, aside }: { children?: ReactNode; title?: ReactNode; main?: ReactNode; aside?: ReactNode }) => <div>{title}{main}{aside}{children}</div>,
  FacePrimary: ({ children, onClick, testId }: { children: ReactNode; onClick?: () => void; testId?: string }) => <button data-testid={testId} onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick, testId }: { children: ReactNode; onClick?: () => void; testId?: string }) => <button data-testid={testId} onClick={onClick}>{children}</button>,
}));
import CounterTabletPage from './CounterTabletPage';

const session = { id: 'synthetic-not-me', plateNo: '5687', step: 'IDENTITY', status: 'IN_PROGRESS', displayJson: '{}',
  customerName: '合成太郎' };
const netError = Object.assign(new Error('synthetic network'), { code: 'ERR_NETWORK' });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  api.poll.mockReset().mockResolvedValueOnce({ session }).mockImplementation(() => new Promise(() => {}));
  api.current.mockReset().mockImplementation(() => new Promise(() => {}));
  api.get.mockReset().mockResolvedValue({ companies: [], selection: null, declared: null, displayJson: '{}' });
  api.reject.mockReset();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(), enumerateDevices: vi.fn().mockResolvedValue([]), addEventListener: vi.fn(), removeEventListener: vi.fn() } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 500) await act(async () => { vi.advanceTimersByTime(500); });
}

describe('A2「私ではありません」が届かないとき（裁定 181）', () => {
  it('届かない間は「送れませんでした」・お礼は出さない・届いたらお礼', async () => {
    let deliver = false;
    api.reject.mockImplementation(() => (deliver ? Promise.resolve() : Promise.reject(netError)));
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByTestId('counter-not-me'));
    await advance(20_000);
    expect(screen.getByText('送れませんでした')).toBeTruthy();
    expect(screen.queryByText('お取引が完了しました')).toBeNull();
    const tries = api.reject.mock.calls.length;

    deliver = true;
    await advance(12_000);
    expect(api.reject.mock.calls.length).toBeGreaterThan(tries);   // 裏で送り続けていた
    expect(screen.getByText('お取引が完了しました')).toBeTruthy();
    expect(screen.queryByText('送れませんでした')).toBeNull();
  }, 30_000);

  it('すぐ届けば「送れませんでした」は一度も出ずにお礼', async () => {
    api.reject.mockResolvedValue(undefined);
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByTestId('counter-not-me'));
    await advance(1_000);
    expect(screen.getByText('お取引が完了しました')).toBeTruthy();
    expect(screen.queryByText('送れませんでした')).toBeNull();
    expect(api.reject).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('終わっていた受付（404）は届いたと数えてお礼', async () => {
    api.reject.mockRejectedValue({ response: { status: 404 } });
    render(<CounterTabletPage />);
    fireEvent.click(await screen.findByTestId('counter-not-me'));
    await advance(1_000);
    expect(screen.getByText('お取引が完了しました')).toBeTruthy();
  }, 30_000);
});

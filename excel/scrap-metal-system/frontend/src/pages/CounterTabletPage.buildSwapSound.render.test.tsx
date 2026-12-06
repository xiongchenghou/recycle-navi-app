// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 🔴 頁が「音を鳴らせるか」を本当に入れ替えの判断へ渡しているか（#1152 A 査読・大王 2026-10-27「营业中不换版」）。
 *
 * <p>判断そのものは `counterAssetBuild.test.ts` の純関数の試験が数える。ここは配線だけ ——
 * 呼び出しに `soundArmed: false` と固定で書いても字面の守衛は緑のままなので、実際に描いて確かめる。
 * 昼（JST 12:00）・客なし・新しい版あり、で: 触れていなければ読み込み直す／触れた後は読み込み直さない。</p>
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'READY', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: () => {} }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceSecondary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  ScanFace: () => <div />, WaitForOperatorFace: () => <div />, ProfileFace: () => <div />,
  DetailsFace: () => <div />, SignatureFace: () => <div />, RegistrationKindFace: () => <div />,
}));
import CounterTabletPage from './CounterTabletPage';

const LOOK_MS = 120_000;
const reload = vi.fn();
let entry: HTMLScriptElement;

beforeEach(() => {
  vi.clearAllMocks();
  // 昼の営業中（JST 12:00）。刻みと時刻だけ偽る —— waitFor の setTimeout は本物のまま
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-10-27T03:00:00Z'));
  entry = document.createElement('script');
  entry.type = 'module';
  entry.src = '/assets/index-RUNNING1.js';
  document.head.appendChild(entry);
  vi.stubGlobal('fetch', vi.fn(async () => ({ text: async () => '<script type="module" src="/assets/index-NEWBUILD.js"></script>' })));
  vi.stubGlobal('location', { ...window.location, reload });
  // 長ポーリングは返さない（返すと即座に張り直して無限に回る）。待機画面＝客なし
  api.poll.mockImplementation(() => new Promise(() => {}));
  api.current.mockImplementation(() => new Promise(() => {}));
  api.get.mockResolvedValue({ companies: [], selection: null });
});
afterEach(() => { cleanup(); entry.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function oneLook() {
  await act(async () => { await vi.advanceTimersByTimeAsync(LOOK_MS); });
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
}

describe('入れ替えの判断へ「音を鳴らせるか」を実際に渡している', () => {
  it('陽性対照: 誰も触れていない（音が出ない）iPad は昼でも新しい版へ読み込み直す', async () => {
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.poll).toHaveBeenCalled());
    await oneLook();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('🔴 一度触れて音が出る iPad は、昼は新しい版が在っても読み込み直さない', async () => {
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.poll).toHaveBeenCalled());
    fireEvent.pointerDown(window);
    await oneLook();
    expect(fetch).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

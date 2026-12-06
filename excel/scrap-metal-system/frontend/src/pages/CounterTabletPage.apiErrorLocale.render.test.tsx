// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 🔴 受付 iPad の React の外の文言（通信エラー等）は客の言語で出る（#1411 A 査読）。
 *
 * <p>受付は言語を画面の state に持ち `ja-JP` から始める。全体の store は既定の中文のまま。
 * `tNow` が store だけを読むと、日本語の客の画面に「无法连接服务器」が出る。</p>
 */
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'READY', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../hooks/useCounterPageVoice', () => ({ useCounterPageVoice: () => {} }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), fetchBranding: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  FaceSecondary: ({ children }: { children: ReactNode }) => <button>{children}</button>,
  ScanFace: () => <div />, WaitForOperatorFace: () => <div />, ProfileFace: () => <div />,
  DetailsFace: () => <div />, SignatureFace: () => <div />, RegistrationKindFace: () => <div />,
}));
import { getApiErrorMessage } from '../api/client';
import { useLayoutStore } from '../stores/useLayoutStore';
import CounterTabletPage from './CounterTabletPage';

const offline = { isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' };
const forbidden = { isAxiosError: true, response: { status: 403, data: {} } };

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  api.poll.mockImplementation(() => new Promise(() => {}));
  api.current.mockImplementation(() => new Promise(() => {}));
  api.get.mockResolvedValue({ companies: [], selection: null });
});
afterEach(cleanup);

describe('受付の通信エラーは客の言語で出る', () => {
  it('🔴 開いた直後は日本語（全体の store が中文でも）', async () => {
    render(<CounterTabletPage />);
    await act(async () => { await Promise.resolve(); });
    expect(getApiErrorMessage(offline, '')).toBe('サーバーに接続できません');
    expect(getApiErrorMessage(forbidden, '')).toBe('この操作を行う権限がありません');
    expect(useLayoutStore.getState().locale).toBe('zh-CN');
  });

  it('🔴 客が言語を替えれば追随し、全体の store は動かない', async () => {
    render(<CounterTabletPage />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: /English|EN/ }));
    expect(getApiErrorMessage(offline, '')).toBe('Cannot connect to the server');
    expect(useLayoutStore.getState().locale).toBe('zh-CN');
  });

  it('🔴 受付を離れたら全体の言語へ戻る', async () => {
    const { unmount } = render(<CounterTabletPage />);
    await act(async () => { await Promise.resolve(); });
    unmount();
    expect(getApiErrorMessage(offline, '')).toBe('无法连接服务器');
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * B6 守り（A 指摘 2026-11-19）: 受付 iPad は言語を画面の state に持つ（全体の store と別）。客が中文へ切り替えた瞬間に
 * 表がまだ無ければ日本語で出し、表が届いたら<b>中文へ描き直す</b>。
 * 🔴 中文の表を読みに行くのは<b>受付の</b> useLocaleTable(locale)（全体の store は ja-JP のまま —— 子の useI18n は
 * 全体の言語しか読まない）。ここを外すと永遠に日本語。
 *
 * <p>vitest は localeSource を 3 語先持ち（localeSource.eager）へ差し替えているので、ここではそれを本番の形
 * （日本語だけ先持ち・中文は手で開ける門）へ戻す。見るのは待機の顔の実物の文言（counter.idle.wait）。</p>
 */
const gate = vi.hoisted(() => {
  let open: (v: unknown) => void = () => {};
  const p = new Promise(r => { open = r; });
  return { p, open: (v: unknown) => open(v) };
});
vi.mock('../i18n/localeSource.eager', async () => {
  const { jaJP } = await import('../i18n/locales/ja-JP');
  return { PRELOADED: { 'ja-JP': jaJP }, LOADERS: { 'zh-CN': () => gate.p, 'en-US': () => new Promise(() => {}) } };
});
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
import { useLayoutStore } from '../stores/useLayoutStore';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import CounterTabletPage from './CounterTabletPage';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.poll.mockImplementation(() => new Promise(() => {}));
  api.current.mockImplementation(() => new Promise(() => {}));
  api.get.mockResolvedValue({ companies: [], selection: null });
});
afterEach(cleanup);

describe('受付: 客が中文へ替えた後に表が届いたら描き直す', () => {
  it('替えた直後（表なし）は日本語、届いたら中文', async () => {
    render(<CounterTabletPage />);
    await act(async () => { await Promise.resolve(); });
    const k = 'counter.idle.wait' as const;
    expect(zhCN[k]).not.toBe(jaJP[k]);
    expect(screen.getByText(jaJP[k])).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /中文/ }));
    expect(screen.getByText(jaJP[k])).toBeTruthy();
    await act(async () => { gate.open(zhCN); await gate.p; });
    expect(screen.getByText(zhCN[k])).toBeTruthy();
    expect(useLayoutStore.getState().locale).toBe('ja-JP');
  });
});

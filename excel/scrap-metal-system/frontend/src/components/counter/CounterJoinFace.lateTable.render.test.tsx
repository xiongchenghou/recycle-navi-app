// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * B6 守り（A 指摘 2026-11-19）: 未登録の頁は<b>日本語＋その下に中文</b>を固定で並べる（JaZh）。中文の表が届くまでは
 * 下の行を同じ高さの空行にし（日本語を 2 行並べない）、届いたら中文で描き直す。
 *
 * <p>vitest は localeSource を 3 語先持ち（localeSource.eager）へ差し替えているので、ここではそれを本番の形
 * （日本語だけ先持ち・中文は手で開ける門）へ戻す。</p>
 */
const gate = vi.hoisted(() => {
  let open: (v: unknown) => void = () => {};
  const p = new Promise(r => { open = r; });
  return { p, open: (v: unknown) => open(v) };
});
vi.mock('../../i18n/localeSource.eager', async () => {
  const { jaJP } = await import('../../i18n/locales/ja-JP');
  return { PRELOADED: { 'ja-JP': jaJP }, LOADERS: { 'zh-CN': () => gate.p, 'en-US': () => new Promise(() => {}) } };
});
vi.mock('../../api/counterAgent', async (orig) => ({
  ...await orig<typeof import('../../api/counterAgent')>(),
  enterCounterTerminal: vi.fn(), submitCounterCode: vi.fn(), enrollCounterTerminal: vi.fn(),
}));
import CounterJoinFace from './CounterJoinFace';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { zhCN } from '../../i18n/locales/zh-CN';

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('受付の接続頁（JaZh）: 中文の表が後から届いたら描き直す', () => {
  it('届く前は中文の行が空行（日本語の重複なし）、届いたら中文', async () => {
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    const zhRows = () => screen.getAllByTestId('counter-join-zh').map(e => e.textContent);
    expect(zhRows().length).toBeGreaterThan(0);
    expect(zhRows().every(x => x === ' ')).toBe(true);
    await act(async () => { gate.open(zhCN); await gate.p; });
    expect(zhRows()).toContain(zhCN['counter.join.unregisteredTitle']);
    expect(zhRows().every(x => x !== ' ')).toBe(true);
  });
});

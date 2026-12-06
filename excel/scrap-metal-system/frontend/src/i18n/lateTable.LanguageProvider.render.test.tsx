// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * B6 守り（A 指摘 2026-11-19）: 中文の表が<b>描いた後に</b>届いたら React が描き直す。
 *
 * <p>vitest は localeSource を 3 語先持ち（localeSource.eager）へ差し替えているので、ここではその差し替え先を
 * 本番の形（日本語だけ先持ち・中文は手で開ける門）へ戻す。index が import する解決後の id と同じなので効く。</p>
 */
const gate = vi.hoisted(() => {
  let open: (v: unknown) => void = () => {};
  const p = new Promise(r => { open = r; });
  return { p, open: (v: unknown) => open(v) };
});
vi.mock('./localeSource.eager', async () => {
  const { jaJP } = await import('./locales/ja-JP');
  return { PRELOADED: { 'ja-JP': jaJP }, LOADERS: { 'zh-CN': () => gate.p, 'en-US': () => new Promise(() => {}) } };
});
import { useI18n } from './useI18n';
import { LanguageProvider } from './LanguageProvider';
import { useLayoutStore } from '../stores/useLayoutStore';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';

/**
 * 🔴 訳を t で memo する呼び手（tourSteps 等の実在の形）。呼び手が描き直されるだけでは足りず、
 * 表が届いたら t の参照も替わらないと memo が日本語のまま残る —— memo 依存の tableVersion はこのため。
 */
function Probe() {
  const { t } = useI18n();
  const label = useMemo(() => t('ledgerConfirm.action'), [t]);
  return <p data-testid="probe">{label}</p>;
}
afterEach(cleanup);

describe('表が後から届いたら描き直す: LanguageProvider の下', () => {
  it('届く前は日本語、届いたら中文', async () => {
    expect(zhCN['ledgerConfirm.action']).not.toBe(jaJP['ledgerConfirm.action']);
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<LanguageProvider><Probe /></LanguageProvider>);
    expect(screen.getByTestId('probe').textContent).toBe(jaJP['ledgerConfirm.action']);
    await act(async () => { gate.open(zhCN); await gate.p; });
    expect(screen.getByTestId('probe').textContent).toBe(zhCN['ledgerConfirm.action']);
  });
});

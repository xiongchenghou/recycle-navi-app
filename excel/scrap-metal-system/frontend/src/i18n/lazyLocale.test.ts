import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * B6（2026-11-18）: 本番の言語表は中文・英語が遅延。vitest は localeSource を 3 語先持ちへ差し替えている
 * （vite.config.ts test.alias）ので、ここだけは本物の localeSource の形を doMock で再現して index を読み直す。
 */
afterEach(() => { vi.resetModules(); vi.doUnmock('./localeSource'); });

async function freshI18n(loaders: Record<string, () => Promise<unknown>>) {
  const { jaJP } = await import('./locales/ja-JP');
  vi.doMock('./localeSource', () => ({ PRELOADED: { 'ja-JP': jaJP }, LOADERS: loaders }));
  return import('./index');
}

describe('言語表の遅延読込', () => {
  it('最初は日本語だけ。未読の中文は日本語へ倒れる（key 名や空は出さない）', async () => {
    const i18n = await freshI18n({ 'zh-CN': () => new Promise(() => {}) });
    expect(i18n.isLocaleLoaded('ja-JP')).toBe(true);
    expect(i18n.isLocaleLoaded('zh-CN')).toBe(false);
    expect(i18n.translate('zh-CN', 'ledgerConfirm.action')).toBe(i18n.translate('ja-JP', 'ledgerConfirm.action'));
  });

  it('読み終わると中文が出て、世代が進み購読者が呼ばれる。2 回呼んでも読むのは 1 回', async () => {
    const { zhCN } = await import('./locales/zh-CN');
    const load = vi.fn(() => Promise.resolve(zhCN));
    const i18n = await freshI18n({ 'zh-CN': load });
    const heard = vi.fn();
    i18n.subscribeLocales(heard);
    const v0 = i18n.localesVersion();
    await Promise.all([i18n.loadLocale('zh-CN'), i18n.loadLocale('zh-CN')]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(i18n.translate('zh-CN', 'ledgerConfirm.action')).toBe(zhCN['ledgerConfirm.action']);
    expect(i18n.localesVersion()).toBe(v0 + 1);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('🔴 読めなくても投げない（日本語のまま）。次に呼べば読み直す', async () => {
    const { enUS } = await import('./locales/en-US');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const load = vi.fn().mockRejectedValueOnce(new Error('chunk 404')).mockResolvedValue(enUS);
    const i18n = await freshI18n({ 'en-US': load });
    await expect(i18n.loadLocale('en-US')).resolves.toBeUndefined();
    expect(i18n.isLocaleLoaded('en-US')).toBe(false);
    expect(warn).toHaveBeenCalled();
    await i18n.loadLocale('en-US');
    expect(i18n.isLocaleLoaded('en-US')).toBe(true);
    warn.mockRestore();
  });

  it('🔴 読み手が同期で投げても reject しない（起動と切替が待っている）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const i18n = await freshI18n({ 'en-US': () => { throw new Error('sync boom'); } });
    await expect(i18n.loadLocale('en-US')).resolves.toBeUndefined();
    expect(i18n.isLocaleLoaded('en-US')).toBe(false);
    expect(i18n.translate('en-US', 'apiError.generic')).toBe(i18n.translate('ja-JP', 'apiError.generic'));
    warn.mockRestore();
  });

  it('本番の localeSource は中文・英語を最初の塊に入れない（静的 import は日本語だけ）', async () => {
    const src = (await import('./localeSource.ts?raw')).default as string;
    const staticImports = [...src.matchAll(/^import\s+[^;]*from\s+'([^']+)'/gm)].map(m => m[1]);
    expect(staticImports.filter(s => s.includes('/locales/'))).toEqual(['./locales/ja-JP']);
    expect(src).toContain("import('./locales/zh-CN')");
    expect(src).toContain("import('./locales/en-US')");
  });
});

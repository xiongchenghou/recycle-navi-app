// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import LanguageQuickSwitch, { nextQuickLocale, QUICK_LOCALES } from './LanguageQuickSwitch';
import { LanguageProvider } from '../i18n/LanguageProvider';
import { useLayoutStore } from '../stores/useLayoutStore';
import layoutSrc from './Layout.tsx?raw';
import mobileSrc from './MobileBottomNav.tsx?raw';

describe('LanguageQuickSwitch（全画面の言語の熱切替）', () => {
  afterEach(() => cleanup());

  it('畳んだ導航では押すたびに次の言語へ回る（末尾の次は先頭）', () => {
    expect(QUICK_LOCALES.map((l) => l.code)).toEqual(['zh-CN', 'ja-JP', 'en-US']);
    expect(nextQuickLocale('zh-CN')).toBe('ja-JP');
    expect(nextQuickLocale('ja-JP')).toBe('en-US');
    expect(nextQuickLocale('en-US')).toBe('zh-CN');
  });

  it('押した瞬間に store の言語が変わり、押された鍵が pressed になる', () => {
    useLayoutStore.getState().setLocale('ja-JP');
    render(<LanguageProvider><LanguageQuickSwitch /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: '中文' }));
    expect(useLayoutStore.getState().locale).toBe('zh-CN');
    expect(screen.getByRole('button', { name: '中文' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '日本語' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('縦・横・手機の導航すべてに置かれている（設定画面へ行かなくても切り替えられる）', () => {
    expect(layoutSrc.match(/<LanguageQuickSwitch\b/g)?.length).toBe(4);
    expect(mobileSrc).toContain('<LanguageQuickSwitch');
  });
});

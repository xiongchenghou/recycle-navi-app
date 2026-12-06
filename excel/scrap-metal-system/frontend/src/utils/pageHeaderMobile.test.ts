import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { mobileSubtitleMode, MOBILE_SUBTITLE_INLINE_MAX } from './pageHeaderMobile';

describe('mobileSubtitleMode（手機の副題: 1 行で添えるか ⓘ に入れるか）', () => {
  it('副題が無ければ none', () => {
    expect(mobileSubtitleMode(undefined)).toBe('none');
    expect(mobileSubtitleMode('')).toBe('none');
    expect(mobileSubtitleMode(null)).toBe('none');
  });
  it('短い文字列（件数・日付）は inline', () => {
    expect(mobileSubtitleMode('2026-11-19')).toBe('inline');
    expect(mobileSubtitleMode('x'.repeat(MOBILE_SUBTITLE_INLINE_MAX))).toBe('inline');
  });
  it('長い説明文は info（文字は削らず ⓘ で全文）', () => {
    expect(mobileSubtitleMode('x'.repeat(MOBILE_SUBTITLE_INLINE_MAX + 1))).toBe('info');
    expect(mobileSubtitleMode('お客様端末（受付）の操作記録から自動集計・管理者のみ')).toBe('info');
  });
  it('要素は既定 inline・画面が override で指定できる', () => {
    const el = createElement('span', null, '¥1,000');
    expect(mobileSubtitleMode(el)).toBe('inline');
    expect(mobileSubtitleMode(el, 'info')).toBe('info');
    expect(mobileSubtitleMode('long'.repeat(10), 'inline')).toBe('inline');
  });
});

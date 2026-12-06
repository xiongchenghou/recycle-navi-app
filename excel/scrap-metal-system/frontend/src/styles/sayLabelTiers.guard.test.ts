import { describe, expect, it } from 'vitest';
import entryCompact from './entry-compact.css?raw';
import zone from '../components/CashHandOverZone.tsx?raw';
import ja from '../i18n/locales/ja-JP.ts?raw';
import zh from '../i18n/locales/zh-CN.ts?raw';
import en from '../i18n/locales/en-US.ts?raw';

/**
 * 「お客様へ告げる額」の見出し（裁定 182）は格の中の幅で 長い／短い／最短 の 3 段に替える。
 * 2026-11-08 実測: 1100・1180・1440 幅で短い見出し「告げる額（伝票合計）」が、1920 幅の英語で長い見出しが「…」に切れていた。
 * 閾値は 11px の字で測った各語の字幅＋1px。格の幅は窓の幅だけで決まり、状態では替わらない（裁定 111）。
 */
const tier = (lang: string, px: number) =>
  new RegExp(`@container say \\(width < ${px}px\\) \\{[^\\n]*:lang\\(${lang}\\)`);

describe('告げる額の見出しは格の幅で 3 段', () => {
  it('格そのものが容器（窓の幅でなく格の中の幅で決める）', () => {
    expect(entryCompact).toMatch(/\.entry-form__say \{ container: say \/ inline-size; \}/);
    expect(entryCompact).toMatch(/\.entry-form__say-label-tiny \{ display: none; \}/);
  });

  it.each([
    ['ja', 155, 111],
    ['zh', 144, 100],
    ['en', 159, 83],
  ])('%s: 長い→短いは %ipx 未満・短い→最短は %ipx 未満', (lang, longToShort, shortToTiny) => {
    expect(entryCompact).toMatch(tier(lang, longToShort));
    expect(entryCompact).toMatch(tier(lang, shortToTiny));
    const tiny = entryCompact.split('\n').find((l) => tier(lang, shortToTiny).test(l)) ?? '';
    // 最短の段は長い・短いの両方を消して最短だけ出す（handover の段の「短いを出す」より強い詳細度）
    expect(tiny).toContain(':is(.entry-form__say-label-long, .entry-form__say-label-short) { display: none; }');
    expect(tiny).toContain('.entry-form__say-label > .entry-form__say-label-tiny { display: inline; }');
  });

  it('最短の見出しを描き、3 語とも訳がある（全文は title）', () => {
    expect(zone).toContain('<span className="entry-form__say-label-tiny">{t(\'slip.totalBreakdown.sayLabelTiny\')}</span>');
    expect(zone).toMatch(/className="entry-form__say-label" title=\{t\('slip\.totalBreakdown\.sayLabel'\)\}/);
    for (const src of [ja, zh, en]) expect(src).toMatch(/'slip\.totalBreakdown\.sayLabelTiny': "[^"]+"/);
  });
});

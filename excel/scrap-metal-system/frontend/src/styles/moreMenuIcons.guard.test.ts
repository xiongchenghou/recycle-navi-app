import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import css from './entry-compact.css?raw';

/**
 * 🔴 「その他 ▾」の菜单で、図標を決めていない項に 20px の黒い四角が出ていた（2026-12-21 発見。受け取る・署名を見る・
 * iPad を閉じる・iPad 画面・OCR テスト）。mask は none だと「隠さない」＝地の色がそのまま出る。
 */
const panelButton = '.entry-form .entry-zone-more__panel button';
const iconOf = (selector: string) => {
  let found: string | undefined;
  postcss.parse(css).walkRules(rule => {
    if (rule.selectors.includes(selector)) rule.walkDecls('--zm-icon', d => { found = d.value; });
  });
  return found;
};

describe('「その他」の菜单の図標', () => {
  it('図標を決めていない項は何も出さない（none にすると黒い四角が出る）', () => {
    expect(iconOf(panelButton)).toBe('linear-gradient(transparent, transparent)');
  });
  it.each(['counter-strip-suspend', 'counter-strip-cancel', 'counter-strip-collect-manual', 'counter-confirm-signature-toggle',
    'counter-confirm-close', 'counter-confirm-reshow', 'counter-strip-dismiss', 'zone-watch-ocr', 'zone-ocr-test', 'zone-force-restart'])('%s は図標を持つ', testId => {
    expect(iconOf(`${panelButton}[data-testid='${testId}']`)).toMatch(/^url\("data:image\/svg\+xml,/);
  });
});

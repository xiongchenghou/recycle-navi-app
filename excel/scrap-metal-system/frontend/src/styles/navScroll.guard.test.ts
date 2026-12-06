import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import css from './index.css?raw';

/**
 * 🔴 メニューの巻く棒（大王 2026-11-25「很多选项选不到」）。旧い棒は 15% の薄さで見えず、しかも
 * 現れた瞬間に行を 11px・細い列の絵を 5.5px 動かしていた（裁定 111 違反・実 Chrome で測った）。
 */
const rules: { sel: string; atRule: string | null; decls: Record<string, string> }[] = [];
postcss.parse(css).walkRules(r => {
  const decls: Record<string, string> = {};
  r.walkDecls(d => { decls[d.prop] = d.value; });
  const parent = r.parent as postcss.AtRule | undefined;
  rules.push({ sel: r.selector, atRule: parent?.type === 'atrule' ? `${parent.name} ${parent.params}` : null, decls });
});
const find = (sel: string) => rules.filter(r => r.sel.split(',').map(s => s.trim()).includes(sel));

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('メニューの巻く棒', () => {
  it('母数: .nav-scroll の規則と棒の規則が在る', () => {
    expect(find('.nav-scroll').length).toBeGreaterThan(0);
    expect(find('.nav-scroll::-webkit-scrollbar-thumb').length).toBe(1);
    expect(find('.dark .nav-scroll::-webkit-scrollbar-thumb').length).toBe(1);
  });

  it('席を常に取る（現れても消えても文字が動かない）', () => {
    expect(find('.nav-scroll').some(r => !r.atRule && r.decls['scrollbar-gutter'] === 'stable')).toBe(true);
  });

  it('Chromium では ::-webkit-scrollbar を使う（scrollbar-width / -color を裸で書くとまるごと無視される）', () => {
    for (const r of find('.nav-scroll').filter(x => !x.atRule)) {
      expect(Object.keys(r.decls)).not.toContain('scrollbar-width');
      expect(Object.keys(r.decls)).not.toContain('scrollbar-color');
    }
  });

  it('棒は地から 3:1 以上（明るい地 #f1f5f9・白／暗い地 #1e293b）', () => {
    const light = find('.nav-scroll::-webkit-scrollbar-thumb')[0].decls['background-color'];
    const dark = find('.dark .nav-scroll::-webkit-scrollbar-thumb')[0].decls['background-color'];
    for (const bg of ['#f1f5f9', '#ffffff']) expect(contrast(light, bg), bg).toBeGreaterThanOrEqual(3);
    expect(contrast(dark, '#1e293b')).toBeGreaterThanOrEqual(3);
  });
});

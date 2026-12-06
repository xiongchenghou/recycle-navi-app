import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import tokensCss from './tokens.css?raw';
import indexCss from './index.css?raw';

// 2026-11-18 色の token を index.css から tokens.css へ純移動（Excel 加載項と共用する口）。
// 壊れ方は 2 つ: ① @import が先頭でなくなり Vite が黙って無視して全画面の色が消える
// ② tokens.css に変数以外の規則が紛れ込み、加載項へ Web の部品様式まで漏れる。
describe('tokens.css split', () => {
  it('index.css は最初の文で tokens.css を @import する', () => {
    const first = postcss.parse(indexCss).nodes.find(n => n.type !== 'comment');
    expect(first?.type).toBe('atrule');
    expect(first && first.type === 'atrule' && first.name).toBe('import');
    expect(first && first.type === 'atrule' && first.params).toBe("'./tokens.css'");
  });

  it('tokens.css は :root と .dark の CSS 変数（と color-scheme）だけを持つ', () => {
    const root = postcss.parse(tokensCss);
    const rules = root.nodes.filter(n => n.type !== 'comment');
    expect(rules.map(n => (n.type === 'rule' ? n.selector : n.type))).toEqual([':root', '.dark']);
    rules.forEach(rule => {
      if (rule.type !== 'rule') return;
      rule.nodes.filter(d => d.type !== 'comment').forEach(d => {
        expect(d.type === 'decl' && (d.prop.startsWith('--') || d.prop === 'color-scheme')).toBe(true);
      });
    });
  });

  it('index.css に :root/.dark の token 定義が二重に残っていない', () => {
    const dup: string[] = [];
    postcss.parse(indexCss).walkRules(rule => {
      if (rule.selector !== ':root' && rule.selector !== '.dark') return;
      rule.walkDecls(d => { if (d.prop.startsWith('--')) dup.push(d.prop); });
    });
    const tokenProps = new Set<string>();
    postcss.parse(tokensCss).walkDecls(d => { tokenProps.add(d.prop); });
    expect(dup.filter(p => tokenProps.has(p))).toEqual([]);
  });
});

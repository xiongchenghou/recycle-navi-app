// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import css from './side-menu.css?raw';

/**
 * 🔴 縦メニューの ★ を外すと、もう二度と付けられなかった（大王 2026-11-01・明日の商用前）。
 * 外した項目の ★ は「行に乗ったときだけ空の星」のはずが、隠す規則（0,4,0）が見せる規則
 * `.side-menu__row:hover .side-menu__star`（0,3,0）に勝ち、乗っても透明のままだった。
 *
 * <p>文字列ではなく<b>実際に順位を付けて</b>決める: side-menu.css の規則を全部読み、実 DOM と同じ入れ子の
 * ★ に当たる opacity を詳細度→出現順で並べて勝者を出す。:hover / :focus-visible は印の class に置き換えて
 * jsdom の matches で当てる（詳細度は同じ 0,1,0）。</p>
 */
type Spec = [number, number, number];
const cmp = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
function specificityOf(selector: string): Spec {
  const acc: Spec = [0, 0, 0];
  selectorParser(root => {
    (root.nodes[0] as selectorParser.Selector).walk(n => {
      if (n.type === 'id') acc[0] += 1;
      else if (n.type === 'class' || n.type === 'attribute') acc[1] += 1;
      else if (n.type === 'tag') acc[2] += 1;
      else if (n.type === 'pseudo') { if (n.value.startsWith('::')) acc[2] += 1; else acc[1] += 1; }
    });
  }).processSync(selector);
  return acc;
}

const STATE: Record<string, string> = { ':hover': '.__hover', ':focus-visible': '.__fv' };

function opacityOf(star: Element): string | undefined {
  let best: { spec: Spec; order: number; value: string } | undefined;
  let order = 0;
  postcss.parse(css).walkDecls('opacity', decl => {
    const rule = decl.parent as postcss.Rule;
    if (rule.type !== 'rule' || rule.parent?.type !== 'root') return;
    order += 1;
    for (const sel of rule.selectors) {
      const probe = sel.replace(/:hover|:focus-visible/g, m => STATE[m]);
      if (!star.matches(probe)) continue;
      const spec = specificityOf(sel);
      if (!best || cmp(spec, best.spec) > 0 || (cmp(spec, best.spec) === 0 && order >= best.order)) best = { spec, order, value: decl.value };
    }
  });
  return best?.value;
}

function mount(opts: { on?: boolean; rowHover?: boolean; focus?: boolean }) {
  document.body.innerHTML = `
    <div class="system-shell"><aside data-side-menu><div class="entry-nav nav-sidebar side-menu">
      <nav><div class="side-menu__row group/row ${opts.rowHover ? '__hover' : ''}">
        <a class="side-menu__pi"></a>
        <button class="side-menu__star ${opts.focus ? '__fv' : ''}" ${opts.on ? 'data-on="true"' : ''}></button>
      </div></nav>
    </div></aside></div>`;
  return document.querySelector('.side-menu__star')!;
}

describe('縦メニューの ★：外した項目にもう一度付けられる', () => {
  it('母数: side-menu.css に ★ の opacity 規則が 3 本以上ある', () => {
    let n = 0;
    postcss.parse(css).walkDecls('opacity', d => { if ((d.parent as postcss.Rule).selector?.includes('side-menu__star')) n += 1; });
    expect(n).toBeGreaterThanOrEqual(3);
  });
  it('付いていない ★ は、平時は見えない（行を静かに保つ）', () => {
    expect(opacityOf(mount({}))).toBe('0');
  });
  it('付いていない ★ は、行に乗ると見える（＝もう一度押せる）', () => {
    expect(opacityOf(mount({ rowHover: true }))).toBe('1');
  });
  it('付いていない ★ は、鍵盤で焦点が来ても見える', () => {
    expect(opacityOf(mount({ focus: true }))).toBe('1');
  });
  it('付いている ★ は、いつも見える', () => {
    expect(opacityOf(mount({ on: true }))).toBe('1');
  });
});

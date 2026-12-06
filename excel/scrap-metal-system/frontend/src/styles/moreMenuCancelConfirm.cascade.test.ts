// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import postcss, { type Rule } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import css from './entry-compact.css?raw';

/**
 * 🔴 「更多 ▾」の取消の確認で、赤い「确定」が白地に白字になって読めなかった（大王 2026-10-10 截图）。
 * 確認の中の釦を整える規則（0,3,1）が、後に書いた「确定」だけの規則（0,3,0）に勝ち、地だけ白へ戻っていた。
 *
 * <p>文字列を見るのではなく<b>実際に順位を付けて</b>決める: entry-compact.css の規則を全部読み、
 * 確認の中の 2 つの釦（実 DOM と同じ入れ子）に当たる宣言を、詳細度→出現順で並べて勝者を出す。
 * 通常・hover・active の 3 状態で、文字と地の対比度が 4.5:1 以上であること。</p>
 */
type Spec = [number, number, number];
function specificityOf(selector: string): Spec {
  const s: Spec = [0, 0, 0];
  const walk = (nodes: selectorParser.Node[]): Spec => {
    const acc: Spec = [0, 0, 0];
    for (const n of nodes) {
      if (n.type === 'id') acc[0] += 1;
      else if (n.type === 'class' || n.type === 'attribute') acc[1] += 1;
      else if (n.type === 'tag') acc[2] += 1;
      else if (n.type === 'pseudo') {
        const name = n.value.toLowerCase();
        if (name.startsWith('::')) acc[2] += 1;
        else if (name === ':where') { /* 0 */ }
        else if ([':is', ':not', ':has'].includes(name)) {
          const best = (n.nodes as selectorParser.Selector[]).map(sel => walk(sel.nodes)).sort(cmp).at(-1) ?? [0, 0, 0];
          acc[0] += best[0]; acc[1] += best[1]; acc[2] += best[2];
        } else acc[1] += 1;
      }
    }
    return acc;
  };
  selectorParser(root => { const r = walk((root.nodes[0] as selectorParser.Selector).nodes); s[0] = r[0]; s[1] = r[1]; s[2] = r[2]; }).processSync(selector);
  return s;
}
const cmp = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** 1920 幅の机上（@media min-width ≤ 1920・max-width なし）で効く規則だけ */
function desktopRules(): Rule[] {
  const out: Rule[] = [];
  postcss.parse(css).walkRules(rule => {
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
      if (p.type === 'atrule') {
        const params = (p as postcss.AtRule).params;
        const min = params.match(/min-width:\s*(\d+)px/); const max = params.match(/max-width:\s*(\d+)px/);
        if ((p as postcss.AtRule).name !== 'media' || (min && Number(min[1]) > 1920) || (max && Number(max[1]) < 1920)) return;
      }
    }
    out.push(rule);
  });
  return out;
}

function confirmDom() {
  document.body.innerHTML = `<form class="entry-form"><div class="entry-zone-more__panel"><span>
    <span role="group" data-testid="counter-strip-cancel-confirm"><span>合成の確認文</span>
      <button type="button" data-testid="counter-strip-cancel-yes">取消</button>
      <button type="button" data-testid="counter-strip-cancel-no">返回</button></span></span></div></form>`;
  return { yes: document.querySelector('[data-testid="counter-strip-cancel-yes"]')!, no: document.querySelector('[data-testid="counter-strip-cancel-no"]')! };
}

type State = 'normal' | 'hover' | 'active';
/** その状態で勝つ値（詳細度→出現順）。:hover/:active はその状態のときだけ当たる */
function winner(el: Element, prop: 'color' | 'background', state: State): string | null {
  let best: { spec: Spec; order: number; value: string } | null = null;
  let order = 0;
  for (const rule of desktopRules()) {
    for (const sel of rule.selectors) {
      order += 1;
      if (/::/.test(sel) || /:focus/.test(sel)) continue;
      if (/:hover/.test(sel) && state !== 'hover') continue;
      if (/:active/.test(sel) && state !== 'active') continue;
      const testable = sel.replace(/:is\(:hover,\s*:active\)|:hover|:active/g, '');
      let hit = false;
      try { hit = el.matches(testable); } catch { hit = false; }
      if (!hit) continue;
      rule.walkDecls(d => {
        const p = d.prop === 'background-color' ? 'background' : d.prop;
        if (p !== prop) return;
        const spec = specificityOf(sel);
        if (!best || cmp(spec, best.spec) > 0 || (cmp(spec, best.spec) === 0 && order >= best.order)) best = { spec, order, value: d.value.trim() };
      });
    }
  }
  return (best as { value: string } | null)?.value ?? null;
}

const hex = (h: string): [number, number, number] => {
  const m = h.trim().match(/^#([0-9a-f]{6})$/i); if (!m) return [NaN, NaN, NaN];
  return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
};
const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (c: [number, number, number]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const contrast = (a: string, b: string) => { const x = lum(hex(a)), y = lum(hex(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

describe('「更多」の取消の確認：赤い「确定」が読める', () => {
  it.each<State>(['normal', 'hover', 'active'])('%s: 地は赤・字は白・対比度 4.5 以上', (state) => {
    const { yes } = confirmDom();
    const bg = winner(yes, 'background', state); const fg = winner(yes, 'color', state);
    expect(fg?.toLowerCase(), `color（${state}）`).toMatch(/^#fff(fff)?$/);
    expect(bg, `background（${state}）`).toMatch(/^#[0-9a-f]{6}$/i);
    const [r, g, b] = hex(bg!);
    expect(r > 150 && g < 60 && b < 60, `赤であること（${bg}）`).toBe(true);
    expect(contrast(bg!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
  it('「返回」は白字にならない（陽性対照：同じ組み立てで別の釦も解ける）', () => {
    const { no } = confirmDom();
    expect(winner(no, 'background', 'normal')).toBe('rgb(var(--card-bg))');
    expect(winner(no, 'color', 'normal')?.toLowerCase()).not.toMatch(/^#fff(fff)?$/);
  });
});

describe('「更多」の「この取引を取消」（右栏から移した・大王 2026-11-25）', () => {
  const dom = () => {
    document.body.innerHTML = `<form class="entry-form"><div class="entry-zone-more__panel">
      <button type="button" data-testid="ipad-bypass-entry">iPad を使わず入力</button>
      <button type="button" data-testid="zone-void-transaction">この取引を取消</button></div></form>`;
    return { item: document.querySelector('[data-testid="zone-void-transaction"]')!, plain: document.querySelector('[data-testid="ipad-bypass-entry"]')! };
  };
  it('字は赤・hover の地は薄い赤（隣の普通の項目は赤くない）', () => {
    const { item, plain } = dom();
    expect(winner(item, 'color', 'normal')).toBe('#d70015');
    expect(winner(item, 'color', 'hover')).toBe('#d70015');
    expect(winner(item, 'background', 'hover')).toBe('#fff1f0');
    expect(winner(plain, 'color', 'normal')).not.toBe('#d70015');
    expect(contrast('#d70015', '#fff1f0')).toBeGreaterThanOrEqual(4.5);
  });
  it('前に何か在るときだけ区切りの線', () => {
    const sep = desktopRules().find(r => /zone-void-transaction/.test(r.selector) && r.nodes.some(d => d.type === 'decl' && d.prop === 'border-top'));
    expect(sep?.selector).toMatch(/:not\(:empty\) ~ button\[data-testid='zone-void-transaction'\]/);
  });
});

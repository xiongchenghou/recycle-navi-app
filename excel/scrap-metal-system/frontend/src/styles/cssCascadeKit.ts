import postcss, { type AtRule } from 'postcss';
import selectorParser from 'postcss-selector-parser';

/**
 * 試験用: 本物の CSS ファイルを読み、要素 1 つに<b>どの宣言が勝つか</b>を詳細度→!important→出現順で決める（jsdom の matches で当否を見る）。
 *
 * <p>同形の CSS 掃除（2026-10-10）で 22 件見つかった「狙った上書きが、より詳細な汎用規則に負けて消える」形
 * （白地に白字・赤い警告が地に沈む 等）を、文字列の照合ではなく<b>実際の勝ち負け</b>で守るための道具。</p>
 *
 * <ul>
 *   <li>@media は画面として評価する: min-width / max-width は {@code width}、print・prefers-*・hover:none・pointer:coarse は当たらない。@supports はそのまま通す</li>
 *   <li>状態: hover / active は、その状態のときだけ当たる。{@code :is(:hover, :active)} はどちらでも当たる</li>
 *   <li>暗色は {@code <html class="dark">}（呼び出し側が付ける）</li>
 *   <li>Tailwind の utility は raw の CSS に無いので、競る utility は呼び出し側が同じ詳細度の写しを {@code sources} に足す</li>
 * </ul>
 */
export type CascadeState = 'normal' | 'hover' | 'active';
type Spec = [number, number, number];

const cmp = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function specificityOf(selector: string): Spec {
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
  let out: Spec = [0, 0, 0];
  selectorParser(root => { out = walk((root.nodes[0] as selectorParser.Selector).nodes); }).processSync(selector);
  return out;
}

function mediaApplies(params: string, width: number): boolean {
  // 画面（印刷でない）・既定の嗜好（暗色は .dark で表す・動きを減らさない・マウスで hover できる）として評価する。
  // ⚠️ @media print を通すと `body * { visibility: hidden !important }` が全部に勝ち、何でも「隠れている」と答える
  if (/\bprint\b|prefers-color-scheme|prefers-reduced-motion|hover:\s*none|pointer:\s*coarse/.test(params)) return false;
  const min = params.match(/min-width:\s*(\d+)px/); const max = params.match(/max-width:\s*(\d+)px/);
  if (min && width < Number(min[1])) return false;
  if (max && width > Number(max[1])) return false;
  return true;
}

export interface CascadeSource { name: string; css: string }
export interface Winner { value: string; important: boolean; selector: string; source: string }

/** 要素 {@code el} の {@code prop} に勝つ宣言。どれも当たらなければ null（継承・初期値）。 */
export function cascadeWinner(sources: CascadeSource[], el: Element, prop: string,
  opts: { state?: CascadeState; width?: number } = {}): Winner | null {
  const state = opts.state ?? 'normal'; const width = opts.width ?? 1920;
  let best: { spec: Spec; order: number; w: Winner } | null = null;
  let order = 0;
  for (const src of sources) {
    postcss.parse(src.css).walkRules(rule => {
      for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
        if (p.type === 'atrule' && (p as AtRule).name === 'media' && !mediaApplies((p as AtRule).params, width)) return;
        if (p.type === 'atrule' && (p as AtRule).name === 'keyframes') return;
      }
      for (const sel of rule.selectors) {
        order += 1;
        if (/::|:focus/.test(sel)) continue;
        const either = /:is\(:hover,\s*:active\)/.test(sel);
        if (either ? state === 'normal' : (/:hover/.test(sel) && state !== 'hover') || (/:active/.test(sel) && state !== 'active')) continue;
        const testable = sel.replace(/:is\(:hover,\s*:active\)|:hover|:active/g, '');
        let hit = false;
        try { hit = el.matches(testable); } catch { hit = false; }
        if (!hit) continue;
        const spec = specificityOf(sel);
        rule.walkDecls(d => {
          const p = d.prop === 'background-color' ? 'background' : d.prop === 'border' ? 'border-color' : d.prop;
          if (p !== prop) return;
          const important = d.important;
          const cand = { spec, order, w: { value: d.value.trim(), important, selector: sel, source: src.name } };
          if (!best) { best = cand; return; }
          if (important !== best.w.important) { if (important) best = cand; return; }
          if (cmp(spec, best.spec) > 0 || (cmp(spec, best.spec) === 0 && order >= best.order)) best = cand;
        });
      }
    });
  }
  return (best as { w: Winner } | null)?.w ?? null;
}

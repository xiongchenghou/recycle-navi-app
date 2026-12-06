// @vitest-environment jsdom
import postcss, { type AnyNode } from 'postcss';
import { expect, it } from 'vitest';
import css from '../../styles/counter-next-action.css?raw';

/** この部品の平坦なセレクタだけを評価する。未知の構文を黙って推測しない。 */
function specificity(selector: string): number[] {
  const ids = selector.match(/#[\w-]+/g) ?? [];
  const attributes = selector.match(/\[[^\]]*\]/g) ?? [];
  const classes = selector.replace(/\[[^\]]*\]/g, '').match(/\.[\w-]+/g) ?? [];
  const tags = selector.replace(/\[[^\]]*\]|[.#][\w-]+/g, '').split(/[\s>+~]+/).filter(Boolean);
  if (tags.some(tag => !/^(\*|[a-z][\w-]*)$/i.test(tag))) throw new Error(`未対応のセレクタ: ${selector}`);
  return [ids.length, attributes.length + classes.length, tags.filter(tag => tag !== '*').length];
}
function wins(next: number[], prior: number[]): boolean {
  const index = next.findIndex((value, i) => value !== prior[i]);
  return index >= 0 && next[index] > prior[index];
}

/** 実CSSを解析し、media・DOM一致・詳細度・important・記述順で宣言を選ぶ。実ブラウザの計測ではない。 */
function resolved(motion: 'on' | 'off', reduce: boolean, active = true, part: 'button' | 'hand' | 'ripple' | 'tap' = 'button'): Record<string, string> {
  const host = document.createElement('div');
  host.className = 'counter-next-action';
  host.dataset.cueHint = 'true';
  host.dataset.cueActive = String(active);
  host.dataset.cueMotion = motion;
  const button = document.createElement('button'); host.append(button);
  const label = document.createElement('span'); label.className = 'counter-tap-label'; button.append(label);
  const tap = document.createElement('span'); tap.className = 'counter-tap'; label.append(tap);
  const ripple = document.createElement('span'); ripple.className = 'counter-tap__ripple'; tap.append(ripple);
  const hand = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); hand.setAttribute('class', 'counter-tap__hand'); tap.append(hand);
  const target = { button, hand, ripple, tap }[part];
  const selected = new Map<string, { value: string; score: number[] }>();
  let order = 0;
  postcss.parse(css).walkRules(rule => {
    for (let ancestor: AnyNode | undefined = rule.parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor.type !== 'atrule') continue;
      if (ancestor.name.endsWith('keyframes')) return;
      if (ancestor.name !== 'media') throw new Error(`未対応の条件: ${ancestor.name}`);
      if (ancestor.params === '(prefers-reduced-motion: reduce)') { if (!reduce) return; }
      else if (ancestor.params === '(prefers-reduced-motion: no-preference)') { if (reduce) return; }
      else throw new Error(`未対応のmedia: ${ancestor.params}`);
    }
    for (const selector of rule.selectors) {
      if (!target.matches(selector)) continue;
      rule.walkDecls(declaration => {
        const score = [Number(Boolean(declaration.important)), ...specificity(selector), ++order];
        const prior = selected.get(declaration.prop);
        if (!prior || wins(score, prior.score)) selected.set(declaration.prop, { value: declaration.value, score });
      });
    }
  });
  return Object.fromEntries([...selected].map(([key, value]) => [key, value.value]));
}

it('手の合図が点いている間だけ、釦が押されて戻る動き（動効 2・2.8 秒）を繰り返す', () => {
  expect(resolved('on', false).animation).toBe('counterTapPress 2800ms cubic-bezier(0.4, 0, 0.2, 1) infinite');
  expect(resolved('off', false).animation ?? 'none').toBe('none');
  expect(resolved('on', false, true, 'tap').display).toBe('block');
  expect(resolved('off', false, true, 'tap').display).toBe('none');
  expect(resolved('on', false, true, 'hand').animation).toContain('counterTapHand 2800ms');
  expect(resolved('on', false, true, 'ripple').animation).toContain('counterTapRipple 2800ms');
});
it('動きを減らす設定では釦も手も動かさず、波紋は出さない（手は止まった絵で指す）', () => {
  expect(resolved('on', true).animation).toBe('none');
  expect(resolved('on', true, true, 'hand').animation).toBe('none');
  expect(resolved('on', true, true, 'tap').display).toBe('block');
  expect(resolved('on', true, true, 'ripple').display).toBe('none');
});
it('案内停止中は両設定とも光も動きも足さない', () => {
  for (const reduce of [false, true]) {
    const style = resolved('off', reduce, false);
    expect(style.animation ?? 'none').toBe('none');
    expect(style['box-shadow']).toBeUndefined();
  }
});

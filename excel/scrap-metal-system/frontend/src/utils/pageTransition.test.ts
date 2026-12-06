import { describe, it, expect } from 'vitest';
import {
  PAGE_TRANSITIONS,
  DEFAULT_PAGE_TRANSITION,
  sanitizePageTransition,
  pageTransitionClass,
  pageTransitionOf,
  type PageTransitionId,
} from './pageTransition';

/**
 * ページ遷移エフェクトの正本テスト。
 *
 * <p>この画面群は描画テストを持たないので、効果表そのものの性質をここで固定する。
 * CSS との対応（class の実在・時間の一致・向き・残留）は
 * {@code pageTransition.guard.test.ts} が別に見る。</p>
 */

describe('sanitizePageTransition — 保存値の消毒（復元側が本体）', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['空文字', ''],
    ['知らない id', 'nope'],
    ['大文字違い', 'FADE'],
    ['将来消した id', 'flip3d'],
    ['数値', 0],
    ['真偽値', true],
    ['オブジェクト', {}],
    ['配列', []],
  ])('%s は既定へ落ちる', (_name, raw) => {
    expect(sanitizePageTransition(raw)).toBe(DEFAULT_PAGE_TRANSITION);
  });

  it.each(PAGE_TRANSITIONS.map(t => [t.id] as [PageTransitionId]))(
    '正しい id はそのまま通る: %s',
    id => {
      expect(sanitizePageTransition(id)).toBe(id);
    },
  );

  // localStorage に居座った不正値でアプリが白くならないこと。
  // useLayoutStore は persist に version も migrate も持たないので、
  // 消毒がここに無いと汚れた端末は更新しても直らない。
  it('不正値でも class を引ける（例外を投げない）', () => {
    expect(() => pageTransitionClass('nope')).not.toThrow();
    expect(pageTransitionClass('nope')).toBe(pageTransitionClass(DEFAULT_PAGE_TRANSITION));
    expect(pageTransitionOf('nope').id).toBe(DEFAULT_PAGE_TRANSITION);
  });
});

describe('pageTransitionClass', () => {
  it("'none' は class を付けない（DOM に何も足さない）", () => {
    expect(pageTransitionClass('none')).toBe('');
  });

  it('none 以外は必ず class を持つ', () => {
    for (const t of PAGE_TRANSITIONS) {
      if (t.id === 'none') continue;
      expect(t.className, `${t.id} に className が無い`).not.toBe('');
    }
  });
});

describe('効果表そのものの性質', () => {
  it('先頭は必ず「なし」— 切る入口がいちばん見つけやすい場所に居る', () => {
    expect(PAGE_TRANSITIONS[0].id).toBe('none');
  });

  it('既定値は表の中に居る', () => {
    expect(PAGE_TRANSITIONS.map(t => t.id)).toContain(DEFAULT_PAGE_TRANSITION);
  });

  it('id と className は重複しない', () => {
    const ids = PAGE_TRANSITIONS.map(t => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const classes = PAGE_TRANSITIONS.map(t => t.className).filter(Boolean);
    expect(new Set(classes).size).toBe(classes.length);
  });

  it("class は全部 'pt-' 始まり（CSS の名前空間を汚さない）", () => {
    for (const t of PAGE_TRANSITIONS) {
      if (!t.className) continue;
      expect(t.className.startsWith('pt-'), `${t.id}: ${t.className}`).toBe(true);
    }
  });

  it("durationMs が 0 なのは 'none' のときだけ", () => {
    for (const t of PAGE_TRANSITIONS) {
      expect(t.durationMs === 0, `${t.id} の時間`).toBe(t.id === 'none');
    }
  });

  // 毎回の導航で人が待つ時間。ここを超えると演出ではなく負担になる。
  it('どの効果も 350ms 以下', () => {
    for (const t of PAGE_TRANSITIONS) {
      expect(t.durationMs, `${t.id} が長すぎる`).toBeLessThanOrEqual(350);
    }
  });

  it('表示順は弱い順（時間が単調に増える）', () => {
    const ms = PAGE_TRANSITIONS.map(t => t.durationMs);
    for (let i = 1; i < ms.length; i++) {
      expect(ms[i], `${PAGE_TRANSITIONS[i].id} が前より短い`).toBeGreaterThanOrEqual(ms[i - 1]);
    }
  });

  it('label と description は全部埋まっている（設定画面が空欄にならない）', () => {
    for (const t of PAGE_TRANSITIONS) {
      expect(t.label.length, `${t.id} の label`).toBeGreaterThan(0);
      expect(t.description.length, `${t.id} の description`).toBeGreaterThan(0);
    }
  });
});

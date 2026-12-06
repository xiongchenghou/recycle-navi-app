import { describe, it, expect } from 'vitest';

/**
 * `bg-primary` / `border-primary` / `text-primary` / `ring-primary` は tailwind.config に<b>無い</b>。
 * 書いてもエラーにならず、CSS が生成されないだけ —— 選択中の釦が「白字＋透明」で見えなくなる
 * （2026-10-15 登録番号しらべ v3 で 7 か所、A の実画面審査で発覚。描画テストは class 名しか見ないので緑のまま）。
 * 青は全仓の慣例どおり `bg-blue-600` / `border-blue-600` / `text-blue-700` を使う。
 */
const SOURCES = import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const UNDEFINED = /(?<![\w-])(?:[a-z-]+:)*(?:bg|border|text|ring)-primary(?![\w-])/g;

describe('tailwind に無い *-primary を使わない', () => {
  it('本番の tsx に 1 つも無い', () => {
    const hits = Object.entries(SOURCES)
      .filter(([path]) => !path.includes('.test.'))
      .flatMap(([path, src]) => (src.match(UNDEFINED) ?? []).map((m) => `${path}: ${m}`));
    expect(hits).toEqual([]);
  });

  it('検出式は既知の書き方を捕まえ、似た正しい class は捕まえない', () => {
    const sample = 'bg-primary border-primary/40 focus-within:border-primary text-primary text-content-primary bg-surface-primary';
    expect(sample.match(UNDEFINED)).toEqual(['bg-primary', 'border-primary', 'focus-within:border-primary', 'text-primary']);
  });
});

import { describe, expect, it } from 'vitest';

// 外場の行の品目は 3 状態（null＝未選択・''＝その他・'gomi'＝ゴミ）。'' は偽なので、`!x.productId` / `x.productId &&` と書くと
// その他の行を「まだ選んでいない」と取り違える（#1561 で 2 か所漏れた: 総重量の取り消しで書かない・秤の取り消しで行ごと消す）。
// 判断は fieldModel の hasProduct / isOtherRow を通す。
const sources = import.meta.glob(['./*.ts', './*.tsx', '!./*.test.ts', '!./*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const TRUTHY = /!\s*[\w.]*\bproductId\b(?!\s*(?:===|!==|==|!=|\?\?))|(?<!(?:===|!==|==|!=)\s*[\w.]*)\bproductId\s*(?:&&|\?(?![?.]))/;

describe('外場の行の品目を真偽で判断しない（その他 "" を取り違える）', () => {
  it('読めた母数がある（glob の空振りで素通りしない）', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(sources['./FieldPage.tsx']?.length ?? 0).toBeGreaterThan(10000);
  });
  it('productId を真偽で使う行が無い', () => {
    const hits = Object.entries(sources).flatMap(([f, s]) => s.split('\n').map((l, i) => [f, i + 1, l.trim()] as const))
      .filter(([, , l]) => !l.startsWith('//') && !l.startsWith('*') && TRUTHY.test(l));
    expect(hits).toEqual([]);
  });
});

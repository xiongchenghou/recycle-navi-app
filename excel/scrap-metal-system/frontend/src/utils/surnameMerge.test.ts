import { describe, it, expect } from 'vitest';
import { mergeSurnameSuggestions } from './surnameMerge';
import { suggestSurnames } from './surnameSuggest';
import type { SurnameSuggestion } from './surnameSuggest';

const kanjiOf = (xs: readonly SurnameSuggestion[]) => xs.map((x) => x.kanji);

describe('mergeSurnameSuggestions — tier1 が空なら現状(v1)と完全一致', () => {
  // これが「辞書が未読み込み/読み込み失敗のときは今までどおり」の契約そのもの。
  it.each(['dubian', 'du', 'tian', 'shichuan', 'zzzz', 'DUBIAN'])('%s', (q) => {
    const tier0 = suggestSurnames(q);
    const merged = mergeSurnameSuggestions(q, tier0, []);
    expect(merged).toEqual(tier0);
  });
});

describe('mergeSurnameSuggestions — 並びの契約', () => {
  const tier0: SurnameSuggestion[] = [{ kanji: '田中', kana: 'たなか', pinyin: 'tianzhong' }];

  it('tier0完全一致 > tier1完全一致 > tier0前方一致 > tier1前方一致', () => {
    const tier0Full: SurnameSuggestion[] = [
      { kanji: 'tier0完全', kana: 'x', pinyin: 'tian' },
      { kanji: 'tier0前方', kana: 'x', pinyin: 'tianabc' },
    ];
    const tier1Full: SurnameSuggestion[] = [
      { kanji: 'tier1完全', kana: 'x', pinyin: 'tian' }, // folded key と一致させる
      { kanji: 'tier1前方', kana: 'x', pinyin: 'tianxyz' },
    ];
    const out = kanjiOf(mergeSurnameSuggestions('tian', tier0Full, tier1Full, 10));
    expect(out).toEqual(['tier0完全', 'tier1完全', 'tier0前方', 'tier1前方']);
  });

  it('tier1 の完全一致判定は折り畳んだキーで行う(zh→z 等)', () => {
    const tier1: SurnameSuggestion[] = [{ kanji: '荘', kana: 'しょう', pinyin: 'zuang' }]; // fold済みキー
    const out = kanjiOf(mergeSurnameSuggestions('zhuang', [], tier1, 10));
    expect(out).toContain('荘');
  });

  it('同じ漢字が両階層に出たら先に来た桶(上位)を残す', () => {
    const tier1WithDup: SurnameSuggestion[] = [{ kanji: '田中', kana: 'たなか', pinyin: 'tianzhong' }];
    const out = mergeSurnameSuggestions('tianzhong', tier0, tier1WithDup, 10);
    expect(out.filter((s) => s.kanji === '田中').length).toBe(1);
  });

  it('limit で打ち切る', () => {
    const many: SurnameSuggestion[] = Array.from({ length: 20 }, (_, i) => ({
      kanji: `姓${i}`,
      kana: 'x',
      pinyin: 'tianabc',
    }));
    expect(mergeSurnameSuggestions('tian', [], many, 5).length).toBe(5);
  });
});

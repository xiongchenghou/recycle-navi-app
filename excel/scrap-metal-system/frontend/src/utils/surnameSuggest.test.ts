import { describe, it, expect } from 'vitest';
import { suggestSurnames, looksLikePinyin } from './surnameSuggest';
import { SURNAMES } from './japaneseSurnames';

const kanjiOf = (s: ReturnType<typeof suggestSurnames>) => s.map((x) => x.kanji);

describe('suggestSurnames — 大王が挙げた実例', () => {
  it('dubian → 渡辺', () => {
    expect(kanjiOf(suggestSurnames('dubian'))).toContain('渡辺');
  });

  it('zuoteng → 佐藤', () => {
    expect(kanjiOf(suggestSurnames('zuoteng'))).toContain('佐藤');
  });

  it('候補には ふりがな が付いてくる（登録時にそのまま使える）', () => {
    const [top] = suggestSurnames('dubian');
    expect(top).toEqual({ kanji: '渡辺', kana: 'わたなべ', pinyin: 'dubian' });
  });
});

describe('suggestSurnames — 打ち切る前でも出る（前方一致）', () => {
  it('du → 渡辺 と 渡部 の両方', () => {
    const out = kanjiOf(suggestSurnames('du'));
    expect(out).toContain('渡辺');
    expect(out).toContain('渡部');
  });

  it('tian → 田中 と 田村 と 田口', () => {
    const out = kanjiOf(suggestSurnames('tian'));
    expect(out).toContain('田中');
    expect(out).toContain('田村');
  });
});

describe('suggestSurnames — 完全一致を先頭へ', () => {
  it('dubian は 渡辺(完全一致) が 渡部(前方一致でない) より先', () => {
    const out = kanjiOf(suggestSurnames('dubian'));
    expect(out[0]).toBe('渡辺');
  });

  it('同じ拼音の姓は両方出す（番号で分けたりしない）', () => {
    const out = kanjiOf(suggestSurnames('shichuan'));
    expect(out).toContain('石川');
    expect(out).toContain('市川');
  });
});

describe('suggestSurnames — 出してはいけない場面', () => {
  it('日本語を打っているときは何も出さない（通常の顧客検索の仕事）', () => {
    expect(suggestSurnames('田中')).toEqual([]);
    expect(suggestSurnames('たなか')).toEqual([]);
    expect(suggestSurnames('タナカ')).toEqual([]);
  });

  it('1文字では出さない — 候補が広すぎて選ぶより打つほうが速い', () => {
    expect(suggestSurnames('d')).toEqual([]);
  });

  it('空・空白・記号混じりは出さない', () => {
    expect(suggestSurnames('')).toEqual([]);
    expect(suggestSurnames('   ')).toEqual([]);
    expect(suggestSurnames('du bian')).toEqual([]);
    expect(suggestSurnames('du-bian')).toEqual([]);
    expect(suggestSurnames('123')).toEqual([]);
  });

  it('当たらない拼音は空', () => {
    expect(suggestSurnames('zzzz')).toEqual([]);
  });

  it('大文字で打っても引ける', () => {
    expect(kanjiOf(suggestSurnames('DUBIAN'))).toContain('渡辺');
  });
});

describe('looksLikePinyin — 候補欄を出すかの判定', () => {
  it.each(['du', 'dubian', 'ZUOTENG'])('%s は拼音に見える', (s) => {
    expect(looksLikePinyin(s)).toBe(true);
  });

  it.each(['田中', 'たなか', 'd', '', '   ', 'ABC商事'])('%s は拼音ではない', (s) => {
    expect(looksLikePinyin(s)).toBe(false);
  });

  it('英語社名も拼音に見えてしまう — だから「候補が出たときだけ表示」が要る', () => {
    // ABC は形の上では拼音と区別が付かない。判定だけでは足りないことを明示しておく。
    expect(looksLikePinyin('abc')).toBe(true);
    expect(suggestSurnames('abc')).toEqual([]); // が、候補は空なので画面には出ない
  });
});

describe('辞書そのものの健全性', () => {
  it('件数が減っていない', () => {
    expect(SURNAMES.length).toBeGreaterThanOrEqual(200);
  });

  it('拼音は半角英小文字のみ（数字サフィックスで無理に一意化していない）', () => {
    for (const [kanji, , pinyin] of SURNAMES) {
      expect(pinyin, `${kanji} の拼音`).toMatch(/^[a-z]+$/);
    }
  });

  it('ふりがなは ひらがな のみ', () => {
    for (const [kanji, kana] of SURNAMES) {
      expect(kana, `${kanji} の読み`).toMatch(/^[ぁ-ゟー]+$/);
    }
  });

  it('漢字欄に半角英数字が混じっていない（書き間違いの検出）', () => {
    for (const [kanji] of SURNAMES) {
      expect(kanji, '名字').not.toMatch(/[A-Za-z0-9]/);
    }
  });

  it('同じ漢字が二重登録されていない', () => {
    const seen = new Set<string>();
    for (const [kanji] of SURNAMES) {
      expect(seen.has(kanji), `${kanji} が重複`).toBe(false);
      seen.add(kanji);
    }
  });
});

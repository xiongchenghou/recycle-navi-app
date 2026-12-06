import { describe, it, expect } from 'vitest';
import { searchSurnameChars, splitKanjiPinyinTail } from './surnameCharPick';

describe('searchSurnameChars — 実データ', () => {
  it('si → 四 を含む', () => {
    const out = searchSurnameChars('si').map((c) => c.char);
    expect(out).toContain('四');
  });

  it('ben → 本 を含む', () => {
    const out = searchSurnameChars('ben').map((c) => c.char);
    expect(out).toContain('本');
  });

  it('song → 松 を含む', () => {
    const out = searchSurnameChars('song').map((c) => c.char);
    expect(out).toContain('松');
  });

  it('日本語・空・記号混じりは空', () => {
    expect(searchSurnameChars('田中')).toEqual([]);
    expect(searchSurnameChars('')).toEqual([]);
    expect(searchSurnameChars('  ')).toEqual([]);
    expect(searchSurnameChars('si-ben')).toEqual([]);
  });

  it('当たらない拼音は空', () => {
    expect(searchSurnameChars('zzzzz')).toEqual([]);
  });

  it('max で打ち切る', () => {
    expect(searchSurnameChars('s', 3).length).toBeLessThanOrEqual(3);
  });
});

describe('splitKanjiPinyinTail', () => {
  it('漢字なし・拼音のみ', () => {
    expect(splitKanjiPinyinTail('sibensong')).toEqual({ kanjiPrefix: '', pinyinTail: 'sibensong' });
  });

  it('漢字プレフィックス + 拼音の尻尾', () => {
    expect(splitKanjiPinyinTail('四tailang')).toEqual({ kanjiPrefix: '四', pinyinTail: 'tailang' });
  });

  it('々・ヶ を含む漢字プレフィックスも通す', () => {
    expect(splitKanjiPinyinTail('佐々木da')).toEqual({ kanjiPrefix: '佐々木', pinyinTail: 'da' });
  });

  it('漢字だけ(拼音の尻尾が無い)は null', () => {
    expect(splitKanjiPinyinTail('田中')).toBeNull();
  });

  it('空文字は null', () => {
    expect(splitKanjiPinyinTail('')).toBeNull();
  });

  it('拼音が混じっていても途中に漢字を挟むと null(末尾が漢字で終わるため)', () => {
    expect(splitKanjiPinyinTail('si四')).toBeNull();
  });

  it('大文字も小文字化して返す', () => {
    expect(splitKanjiPinyinTail('SIBENSONG')).toEqual({ kanjiPrefix: '', pinyinTail: 'sibensong' });
  });
});

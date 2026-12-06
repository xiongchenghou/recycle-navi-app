import { describe, it, expect } from 'vitest';
import { splitFurigana } from './furiganaSegments';

describe('splitFurigana — 大王が指摘した実例', () => {
  it('（株）クラフト — 片仮名には読みを付けない', () => {
    expect(splitFurigana('（株）クラフト', 'かぶしきがいしゃくらふと')).toEqual([
      { text: '（株）', kana: 'かぶしきがいしゃ' },
      { text: 'クラフト' },
    ]);
  });

  it('柳沢 — 全部漢字なら全体に1つ', () => {
    expect(splitFurigana('柳沢', 'やなぎさわ')).toEqual([
      { text: '柳沢', kana: 'やなぎさわ' },
    ]);
  });

  it('森下興業株式会社 — 長い社名も全体に1つ', () => {
    expect(splitFurigana('森下興業株式会社', 'ひぐちこうぎょうかぶしきがいしゃ')).toEqual([
      { text: '森下興業株式会社', kana: 'ひぐちこうぎょうかぶしきがいしゃ' },
    ]);
  });

  it('仮名が真ん中 — 前後の漢字へ読みが分かれる', () => {
    expect(
      splitFurigana('有限会社ヤマダ金属工業所', 'ゆうげんがいしゃやまだきんぞくこうぎょうしょ')
    ).toEqual([
      { text: '有限会社', kana: 'ゆうげんがいしゃ' },
      { text: 'ヤマダ' },
      { text: '金属工業所', kana: 'きんぞくこうぎょうしょ' },
    ]);
  });
});

describe('splitFurigana — 仮名の境界', () => {
  it('長音符を含む片仮名がアンカーになる', () => {
    expect(splitFurigana('（株）サービス', 'かぶしきがいしゃさーびす')).toEqual([
      { text: '（株）', kana: 'かぶしきがいしゃ' },
      { text: 'サービス' },
    ]);
  });

  it('小書き仮名（ャュョッ）を含むアンカー', () => {
    expect(splitFurigana('東京シャッター', 'とうきょうしゃったー')).toEqual([
      { text: '東京', kana: 'とうきょう' },
      { text: 'シャッター' },
    ]);
  });

  it('濁音・半濁音を含むアンカー', () => {
    expect(splitFurigana('株式会社ガード', 'かぶしきがいしゃがーど')).toEqual([
      { text: '株式会社', kana: 'かぶしきがいしゃ' },
      { text: 'ガード' },
    ]);
  });

  it('中黒は読みに現れないので落として照合する', () => {
    expect(splitFurigana('（株）クラフト・サービス', 'かぶしきがいしゃくらふとさーびす')).toEqual([
      { text: '（株）', kana: 'かぶしきがいしゃ' },
      { text: 'クラフト・サービス' },
    ]);
  });

  it('元から平仮名の区間もアンカーになる', () => {
    expect(splitFurigana('やまだ商店', 'やまだしょうてん')).toEqual([
      { text: 'やまだ' },
      { text: '商店', kana: 'しょうてん' },
    ]);
  });
});

describe('splitFurigana — 注音しない場合', () => {
  it('読みが空なら注音しない', () => {
    expect(splitFurigana('柳沢', '')).toEqual([{ text: '柳沢' }]);
    expect(splitFurigana('柳沢', null)).toEqual([{ text: '柳沢' }]);
    expect(splitFurigana('柳沢', undefined)).toEqual([{ text: '柳沢' }]);
  });

  it('読みが空白だけでも注音しない', () => {
    expect(splitFurigana('柳沢', '   ')).toEqual([{ text: '柳沢' }]);
  });

  it('名前が全部仮名なら注音しない（読みが来ていても）', () => {
    expect(splitFurigana('ヤマダ', 'やまだ')).toEqual([{ text: 'ヤマダ' }]);
    expect(splitFurigana('やまだ', 'やまだ')).toEqual([{ text: 'やまだ' }]);
  });

  it('名前が空なら空配列', () => {
    expect(splitFurigana('', 'やまだ')).toEqual([]);
  });
});

describe('splitFurigana — 辻褄が合わなければ全体注音へ落とす', () => {
  // Kuromoji の読みは字面と一致しないことがある。
  // 間違った対応を見せるより、全体に1つ付けたほうが安全。

  it('アンカーが読みの中に無ければ諦める', () => {
    // 「ヶ丘」は「がおか」と読まれ、アンカー「ヶ」が読みに現れない
    expect(splitFurigana('自由ヶ丘', 'じゆうがおか')).toEqual([
      { text: '自由ヶ丘', kana: 'じゆうがおか' },
    ]);
  });

  it('漢字区間に配る読みが残らなければ諦める', () => {
    // 「田中タナカ」の読みが「たなか」だけ → 前の「田中」の読みが空になる
    expect(splitFurigana('田中タナカ', 'たなか')).toEqual([
      { text: '田中タナカ', kana: 'たなか' },
    ]);
  });

  it('読みが余れば諦める', () => {
    // 末尾が仮名なのに読みがまだ残っている
    expect(splitFurigana('東京ヤマダ', 'とうきょうやまだしょうてん')).toEqual([
      { text: '東京ヤマダ', kana: 'とうきょうやまだしょうてん' },
    ]);
  });

  it('先頭が仮名なのにその前に読みがあれば諦める', () => {
    expect(splitFurigana('ヤマダ商店', 'かぶしきやまだしょうてん')).toEqual([
      { text: 'ヤマダ商店', kana: 'かぶしきやまだしょうてん' },
    ]);
  });
});

describe('splitFurigana — 端のアンカーは端に固定（貪欲照合の防止）', () => {
  it('末尾のアンカーが手前に食い込まない', () => {
    // 左から indexOf すると末尾の「く」が4文字目に当たり「金属＝きんぞ」に削れる
    expect(splitFurigana('ク金属ク', 'くきんぞくく')).toEqual([
      { text: 'ク' },
      { text: '金属', kana: 'きんぞく' },
      { text: 'ク' },
    ]);
  });

  it('同じアンカーが複数あっても中央の読みが正しく残る', () => {
    expect(splitFurigana('アア商会アア', 'ああしょうかいああ')).toEqual([
      { text: 'アア' },
      { text: '商会', kana: 'しょうかい' },
      { text: 'アア' },
    ]);
  });
});

describe('splitFurigana — ヶ は読みに現れないのでアンカーにしない', () => {
  it('緑ヶ丘クラフト — ヶ で全体を諦めず、クラフトだけ剥がせる', () => {
    expect(splitFurigana('緑ヶ丘クラフト', 'みどりがおかくらふと')).toEqual([
      { text: '緑ヶ丘', kana: 'みどりがおか' },
      { text: 'クラフト' },
    ]);
  });

  it('三ヶ日青果 — ヶ だけなら全体注音', () => {
    expect(splitFurigana('三ヶ日青果', 'みっかびせいか')).toEqual([
      { text: '三ヶ日青果', kana: 'みっかびせいか' },
    ]);
  });
});

describe('splitFurigana — 記号・英数字', () => {
  it('英数字は漢字と同じ「読みが要る側」に入る', () => {
    expect(splitFurigana('ABC商事', 'えーびーしーしょうじ')).toEqual([
      { text: 'ABC商事', kana: 'えーびーしーしょうじ' },
    ]);
  });

  it('括弧は読みが要る側 — （株）が独立したアンカー前区間になる', () => {
    const out = splitFurigana('（有）タナカ', 'ゆうげんがいしゃたなか');
    expect(out).toEqual([
      { text: '（有）', kana: 'ゆうげんがいしゃ' },
      { text: 'タナカ' },
    ]);
  });
});

describe('splitFurigana — 表示側が壊れない保証', () => {
  it('分節の text を繋ぐと必ず元の名前に戻る', () => {
    const cases: [string, string][] = [
      ['（株）クラフト', 'かぶしきがいしゃくらふと'],
      ['有限会社ヤマダ金属工業所', 'ゆうげんがいしゃやまだきんぞくこうぎょうしょ'],
      ['柳沢', 'やなぎさわ'],
      ['自由ヶ丘', 'じゆうがおか'],
      ['やまだ商店', 'やまだしょうてん'],
      ['ABC商事', 'えーびーしーしょうじ'],
    ];
    for (const [name, kana] of cases) {
      expect(splitFurigana(name, kana).map((s) => s.text).join('')).toBe(name);
    }
  });

  it('読みを繋ぐと元の読みの部分列になる（勝手に足さない）', () => {
    const out = splitFurigana('有限会社ヤマダ金属工業所', 'ゆうげんがいしゃやまだきんぞくこうぎょうしょ');
    const joined = out.map((s) => s.kana ?? '').join('');
    expect('ゆうげんがいしゃやまだきんぞくこうぎょうしょ').toContain(joined.slice(0, 8));
    expect(joined).toBe('ゆうげんがいしゃきんぞくこうぎょうしょ'); // やまだ は片仮名側へ吸収済み
  });
});

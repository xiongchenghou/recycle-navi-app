// @vitest-environment jsdom
//
// この 1 ファイルだけ jsdom で走らせる（PlateCard.render.test.tsx と同じ理由）。
//
// **なぜ純関数のテストだけで足りないか。**
// splitFurigana が正しく分節しても、`<ruby>` の組み立て方を間違えると画面は直らない。
// とくに「読みを付けない区間」は **<rt> が無いこと**が要件であって、
// 分節データの形をいくら固定してもそこは守れない。ここでは実 DOM だけを見る。

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import FuriganaText from './FuriganaText';

afterEach(cleanup);

/** ルビが振られた区間 = <ruby> の一覧を [表示文字, 読み] で取り出す */
function rubies(c: HTMLElement): [string, string][] {
  return Array.from(c.querySelectorAll('ruby')).map((r) => {
    const rt = r.querySelector('rt');
    const kana = rt?.textContent ?? '';
    // <ruby> の textContent は本文＋rt なので、rt 分を取り除く
    const text = (r.textContent ?? '').slice(0, (r.textContent ?? '').length - kana.length);
    return [text, kana];
  });
}

describe('FuriganaText — 大王が指摘した実例', () => {
  it('（株）クラフト — 片仮名の上には <rt> を出さない', () => {
    const { container } = render(
      <FuriganaText name="（株）クラフト" kana="かぶしきがいしゃくらふと" />
    );
    expect(rubies(container)).toEqual([['（株）', 'かぶしきがいしゃ']]);
    // 「クラフト」は素のテキストとして出ており、読みは付いていない
    expect(container.textContent).toBe('（株）かぶしきがいしゃクラフト');
    expect(container.querySelectorAll('rt')).toHaveLength(1);
  });

  it('柳沢 — 全部漢字なら <ruby> は1つ', () => {
    const { container } = render(<FuriganaText name="柳沢" kana="やなぎさわ" />);
    expect(rubies(container)).toEqual([['柳沢', 'やなぎさわ']]);
  });

  it('仮名が真ん中 — <ruby> が2つに割れ、片仮名側には付かない', () => {
    const { container } = render(
      <FuriganaText name="有限会社ヤマダ金属工業所" kana="ゆうげんがいしゃやまだきんぞくこうぎょうしょ" />
    );
    expect(rubies(container)).toEqual([
      ['有限会社', 'ゆうげんがいしゃ'],
      ['金属工業所', 'きんぞくこうぎょうしょ'],
    ]);
    expect(container.querySelectorAll('rt')).toHaveLength(2);
  });
});

describe('FuriganaText — ルビを出さない場合', () => {
  it('読みが無ければ <ruby> も <rt> も出さない', () => {
    const { container } = render(<FuriganaText name="柳沢" />);
    expect(container.querySelectorAll('ruby')).toHaveLength(0);
    expect(container.querySelectorAll('rt')).toHaveLength(0);
    expect(container.textContent).toBe('柳沢');
  });

  it('名前が全部片仮名なら読みが来ていてもルビ無し', () => {
    const { container } = render(<FuriganaText name="ヤマダ" kana="やまだ" />);
    expect(container.querySelectorAll('rt')).toHaveLength(0);
    expect(container.textContent).toBe('ヤマダ');
  });

  it('nameKana が null / 空文字でも落ちない', () => {
    expect(() => render(<FuriganaText name="柳沢" kana={null} />)).not.toThrow();
    cleanup();
    expect(() => render(<FuriganaText name="柳沢" kana="" />)).not.toThrow();
  });
});

describe('FuriganaText — 呼び出し側の指定が効く', () => {
  it('rtClassName が <rt> に乗る（画面ごとの字号を保つ）', () => {
    const { container } = render(
      <FuriganaText name="柳沢" kana="やなぎさわ" rtClassName="text-[9px] text-content-tertiary" />
    );
    const rt = container.querySelector('rt');
    expect(rt?.className).toContain('text-[9px]');
    expect(rt?.className).toContain('text-content-tertiary');
  });
});

describe('FuriganaText — 名前は絶対に欠けない', () => {
  it.each([
    ['（株）クラフト', 'かぶしきがいしゃくらふと'],
    ['有限会社ヤマダ金属工業所', 'ゆうげんがいしゃやまだきんぞくこうぎょうしょ'],
    ['柳沢', 'やなぎさわ'],
    ['緑ヶ丘クラフト', 'みどりがおかくらふと'],
    ['森下興業株式会社', 'ひぐちこうぎょうかぶしきがいしゃ'],
    ['やまだ商店', 'やまだしょうてん'],
  ])('%s — <rt> を除いた表示文字が元の名前と一致する', (name, kana) => {
    const { container } = render(<FuriganaText name={name} kana={kana} />);
    // rt を DOM から取り除くと、残る文字列は元の名前そのもの
    container.querySelectorAll('rt').forEach((rt) => rt.remove());
    expect(container.textContent).toBe(name);
  });
});

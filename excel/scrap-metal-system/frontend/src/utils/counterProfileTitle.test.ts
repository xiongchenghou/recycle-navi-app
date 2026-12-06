import { describe, expect, it } from 'vitest';
import { PROFILE_TITLE_ROW_PX, profileTitleFit, profileTitleWidthUnits, profileUsesNameTitle } from './counterProfileTitle';

describe('確認頁の見出しの字の段（3-9・省略号で切らない）', () => {
  it('短い名前は 40px 1 行・中くらいは 32px・長いのは 26px 2 行・入らなければ null（今までの見出し）', () => {
    expect(profileTitleFit('山田 太郎', 'ja-JP')).toEqual({ fontPx: 40, lines: 1 });
    expect(profileTitleFit('サンプル ジョナサン', 'ja-JP')).toEqual({ fontPx: 32, lines: 1 });
    expect(profileTitleFit('株式会社サンプル金属 営業部 山田 太郎', 'ja-JP')).toEqual({ fontPx: 26, lines: 2 });
    expect(profileTitleFit('あ'.repeat(40), 'ja-JP')).toBeNull();
  });

  it('名前が空・空白だけなら null', () => {
    expect(profileTitleFit('', 'ja-JP')).toBeNull();
    expect(profileTitleFit('   ', 'en-US')).toBeNull();
  });

  it('幅で決める: 半角の「TARO YAMADA」は 11 字でも 40px に入る', () => {
    expect(profileTitleWidthUnits('TARO YAMADA')).toBeLessThan(profileTitleWidthUnits('サンプル ジョナサン'));
    expect(profileTitleFit('TARO YAMADA', 'en-US')).toEqual({ fontPx: 40, lines: 1 });
  });

  it('日本語だけ「 様」の幅を足す（境目の名前で段が変わる）', () => {
    const name = 'あいうえおかきく'; // 8 単位: 中英は 40px、日本語は 様 を足して 32px
    expect(profileTitleFit(name, 'zh-CN')).toEqual({ fontPx: 40, lines: 1 });
    expect(profileTitleFit(name, 'ja-JP')).toEqual({ fontPx: 32, lines: 1 });
  });

  it('1 字ごとの幅: 半角空白 0.3・全角空白 1・半角英数と半角カナ 0.62・全角 1', () => {
    expect(profileTitleWidthUnits(' ')).toBeCloseTo(0.3);
    expect(profileTitleWidthUnits('　')).toBe(1);
    expect(profileTitleWidthUnits('A')).toBeCloseTo(0.62);
    expect(profileTitleWidthUnits('ｱ')).toBeCloseTo(0.62);
    expect(profileTitleWidthUnits('あ')).toBe(1);
  });

  it('🔴 段の境目は「以下」で数える（9・15・34 単位ちょうどは上の段に入る）', () => {
    const zh = (n: number) => profileTitleFit('あ'.repeat(n), 'zh-CN');
    expect(zh(9)).toEqual({ fontPx: 40, lines: 1 });
    expect(zh(10)).toEqual({ fontPx: 32, lines: 1 });
    expect(zh(15)).toEqual({ fontPx: 32, lines: 1 });
    expect(zh(16)).toEqual({ fontPx: 26, lines: 2 });
    expect(zh(34)).toEqual({ fontPx: 26, lines: 2 });
    expect(zh(35)).toBeNull();
  });

  it('行の高さは 26px 2 行と種別の釦（56px）が入る高さ', () => {
    expect(PROFILE_TITLE_ROW_PX).toBeGreaterThanOrEqual(Math.ceil(26 * 1.2 * 2));
    expect(PROFILE_TITLE_ROW_PX).toBeGreaterThanOrEqual(56);
  });
});

describe('名前の見出しを使う便', () => {
  const none = { kind: 'none' } as const;
  it('個人で名前があり帯が無いときだけ', () => {
    expect(profileUsesNameTitle({ name: '山田 太郎', resignNotice: none, corporate: false })).toBe(true);
    expect(profileUsesNameTitle({ name: '', resignNotice: none, corporate: false })).toBe(false);
    expect(profileUsesNameTitle({ name: null, resignNotice: none, corporate: false })).toBe(false);
    expect(profileUsesNameTitle({ name: '  　', resignNotice: none, corporate: false })).toBe(false);
    expect(profileUsesNameTitle({ name: '山田 太郎', resignNotice: none, corporate: true })).toBe(false);
    expect(profileUsesNameTitle({ name: '山田 太郎', resignNotice: { kind: 'signed' }, corporate: false })).toBe(false);
    expect(profileUsesNameTitle({ name: '山田 太郎', resignNotice: { kind: 'printed' }, corporate: false })).toBe(false);
  });
});

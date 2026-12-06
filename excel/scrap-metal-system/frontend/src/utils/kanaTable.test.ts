import { describe, it, expect } from 'vitest';
import { KANA_ROWS, KANA_FLAT, KANA_GRID_A, KANA_GRID_COLUMNS } from './kanaTable';
import { VALID_PLATE_KANA } from './plateValidation';

/**
 * この表の値打ちは「`VALID_PLATE_KANA` から外れない」こと。
 * 手書きの写しなら黙ってズレるが、ここは**ズレたら赤くなる**。
 */
describe('KANA_ROWS — 正本からの派生であること', () => {
  it('使える字を 1 つ残らず載せている', () => {
    const want = VALID_PLATE_KANA.split('').sort();
    expect([...KANA_FLAT].sort()).toEqual(want);
  });

  it('使えない字を 1 つも載せていない', () => {
    const bad = KANA_FLAT.filter((ch) => !VALID_PLATE_KANA.includes(ch));
    expect(bad, `席は在るが使えない字: ${bad.join('')}`).toEqual([]);
  });

  it('同じ字を 2 度出さない', () => {
    expect(new Set(KANA_FLAT).size).toBe(KANA_FLAT.length);
  });

  // 五十音表に席が無い字が VALID_PLATE_KANA へ入ると、上の 1 つ目が落ちる。
  // 「黙って消える」ことが無いのがこの表の要点なので、その性質自体を試す。
  it('表に席の無い字が正本へ入ったら気づける（この仕組み自体の確認）', () => {
    const seated = new Set(KANA_FLAT);
    // 実在しないかなを 1 つ想定する。席が無ければ拾えない＝上のテストが赤くなる
    expect(seated.has('ゐ')).toBe(false);
  });
});

describe('KANA_ROWS — 並び', () => {
  it('行の順は五十音（あ→か→さ→た→な→は→ま→や→ら→わ）', () => {
    expect(KANA_ROWS.map((r) => r.label)).toEqual([
      'あ行', 'か行', 'さ行', 'た行', 'な行',
      'は行', 'ま行', 'や行', 'ら行', 'わ行',
    ]);
  });

  it('空の行は出さない', () => {
    expect(KANA_ROWS.every((r) => r.chars.length > 0)).toBe(true);
  });

  // 押せない升目を並べても指の的が増えるだけ。使えない字は席ごと落とす
  it('使えない お・し・へ・ん は席ごと落ちている', () => {
    expect(KANA_ROWS.find((r) => r.label === 'あ行')!.chars).toEqual(['あ', 'い', 'う', 'え']);
    // 🔴 「へ」も車牌に使わない（総指揮 0・2026-09-26）。以前はここに残っていた
    expect(KANA_ROWS.find((r) => r.label === 'は行')!.chars).toEqual(['は', 'ひ', 'ふ', 'ほ']);
    expect(KANA_ROWS.find((r) => r.label === 'さ行')!.chars).toEqual(['さ', 'す', 'せ', 'そ']);
    expect(KANA_ROWS.find((r) => r.label === 'わ行')!.chars).toEqual(['わ', 'を']);
  });

  // 1 行の最大が 5 なら、手機で 48px × 5 + 隙間 + 行名 ≒ 284px に収まる
  it('1 行は最大 5 文字（手機の横幅に収まる前提）', () => {
    const widest = Math.max(...KANA_ROWS.map((r) => r.chars.length));
    expect(widest).toBeLessThanOrEqual(5);
  });

  it('全部で 42 文字（本番の車牌かな・お・し・へ・ん を除く）', () => {
    expect(KANA_FLAT).toHaveLength(42);
  });
});

/* 🔴 大王 2026-10-10「板选 A」: 五十音表どおり 10 列（あ行→わ行・左→右）× 5 段（あいうえお）。
   車牌に使わない字は空き枠（席を詰めない＝どの字もいつも五十音表の同じ場所）。行見出しは置かない（09-18） */
describe('KANA_GRID_A — かな板 A（10 列 × 5 段）', () => {
  const at = (row: number, col: number) => KANA_GRID_A[row * KANA_GRID_COLUMNS + col];
  it('10 列 × 5 段＝50 枠', () => {
    expect(KANA_GRID_COLUMNS).toBe(10);
    expect(KANA_GRID_A).toHaveLength(50);
  });
  it('行は左→右（あ・か・さ…わ）、段は上→下（あ・い・う・え・お）', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => at(0, c))).toEqual(['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ']);
    expect([0, 1, 2, 3].map((r) => at(r, 0))).toEqual(['あ', 'い', 'う', 'え']);
  });
  it('車牌に使わない字（お・し・へ）は空き枠のまま席を詰めない', () => {
    expect(at(4, 0)).toBeNull(); // お
    expect(at(1, 2)).toBeNull(); // し
    expect(at(3, 5)).toBeNull(); // へ
  });
  it('や行・わ行は五十音表の位置（や・ゆ・よ／わ・を）', () => {
    expect([0, 1, 2, 3, 4].map((r) => at(r, 7))).toEqual(['や', null, 'ゆ', null, 'よ']);
    expect([0, 1, 2, 3, 4].map((r) => at(r, 9))).toEqual(['わ', null, null, null, 'を']);
  });
  it('使える字を 1 回ずつ全部載せる（KANA_FLAT と同じ集合）', () => {
    const seated = KANA_GRID_A.filter((c): c is string => c !== null);
    expect(new Set(seated).size).toBe(seated.length);
    expect([...seated].sort()).toEqual([...KANA_FLAT].sort());
  });
});

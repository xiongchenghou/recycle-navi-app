import { describe, it, expect } from 'vitest';
import src from './CounterTabletPage.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 段の並べ替え（§7.2d-2・2026-09-20）が<b>iPad の配線にも通っている</b>ことを源码で釘付けにする。
 *
 * <h2>🔴 なぜ字面を見るのか</h2>
 *
 * <p>後端は enum 1 か所で並びを持つが、<b>どの画面から次のどこへ行くか</b>は
 * この頁の 3 か所の呼び出しにしか無い。片方だけ直すと:</p>
 * <ul>
 *   <li>申告の頁が {@code advance('DETAILS')} のままなら、客は<b>署名を飛ばして</b>明細へ行く
 *       —— 法定の署名が無いまま終わり、画面は何も言わない</li>
 *   <li>署名が {@code confirm(…,'SIGNATURE')} のままなら、そこで status が COMPLETED になり
 *       <b>明細の頁に着いた瞬間に受付が終わっている</b>（客の確認が記録に残らない）</li>
 * </ul>
 *
 * <p>どちらも例外もテストの赤も出ない。この頁には描画テストが無い（4,000 行超）ので、
 * `counterDeclaredFillWiring.guard.test.ts` と同じ作法で<b>呼び出しの形</b>を見る。</p>
 */
const code = codeOnly(src);

describe('前提: 材料と切り出しが壊れていない', () => {
  it('ソースが読めていて、コメント除去がコードを食っていない', () => {
    expect(sourceMaterialProblems('CounterTabletPage.tsx', src)).toEqual([]);
  });

  it('陽性対照: 段を進める関数と署名の処理が実在する', () => {
    expect(code).toContain('const advance = useCallback');
    expect(code).toContain('const handleSign = useCallback');
    expect(code).toContain('const finishAfterDetails = useCallback');
  });
});

describe('🔴 客が歩く順は 証明書 → ご確認 → 署名 → 明細', () => {
  it('申告の頁を抜けたら<b>署名</b>へ（明細へ飛ばさない）', () => {
    const confirm = sliceAround(code, 'const confirmRegistration = async', 0, 900);
    expect(confirm).toContain("advance('SIGNATURE'");
    expect(confirm).not.toContain("advance('DETAILS'");
  });

  it('署名したら明細へ進む —— <b>ここで受付を終えない</b>', () => {
    /* ⚠️ 文字数で切ると<b>隣の関数まで食う</b>（`finishAfterDetails` は当然 confirm を呼ぶ）。
       否定の断言は切り出しが広すぎると意味が反転するので、関数の境目で切る。 */
    const from = code.indexOf('const handleSign = useCallback');
    const to = code.indexOf('const finishAfterDetails = useCallback');
    expect(from, 'handleSign が見つかる').toBeGreaterThan(-1);
    expect(to, 'finishAfterDetails が handleSign の後ろに在る').toBeGreaterThan(from);
    const sign = code.slice(from, to);
    expect(sign).toContain("advance('DETAILS'");
    expect(sign).toContain('postCounterSignature(');
    // confirm は status を COMPLETED にする。ここで呼ぶと明細の確認が記録に残らない
    expect(sign).not.toContain('confirmCounterSession(');
    expect(sign).not.toContain('finish()');
  });

  /* 🔴 大王 2026-09-26「印刷后禁止重签」: 伝票に結び付いた後の書き直しは後端が 409（SIGNATURE_LOCKED）で断る。
     iPad は<b>元の署名のまま明細へ進む</b> —— 失敗を丸ごと握って止まると、客は署名の頁で何も起きないまま立ち尽くす。 */
  it('署名が結び付き済みで断られたら、元の署名のまま明細へ進む（署名の頁で止まらない）', () => {
    const from = code.indexOf('const handleSign = useCallback');
    const to = code.indexOf('const finishAfterDetails = useCallback');
    const sign = code.slice(from, to);
    const locked = sign.indexOf('isSignatureLocked(');
    expect(locked, 'handleSign が断りの種類を見分ける').toBeGreaterThan(-1);
    expect(sign.indexOf("advance('DETAILS'"), '明細へ進む呼び出しは見分けの後に在る').toBeGreaterThan(locked);
  });

  it('受付を終える口は<b>明細の確認だけ</b>で、段は DETAILS を渡す', () => {
    const from = code.indexOf('const finishAfterDetails = useCallback');
    const to = code.indexOf('const shownPlate =', from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const fin = code.slice(from, to);
    expect(fin).toContain('confirmCounterSession(');
    expect(fin).toContain("'DETAILS'");
    expect(fin).toContain('finish()');
  });

  it('明細の面の「確認」がその口を呼ぶ（画面と関数が繋がっている）', () => {
    const face = sliceAround(code, "step === 'DETAILS' &&", 0, 500);
    expect(face).toContain('finishAfterDetails()');
  });
});

import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

const CODE = codeOnly(SlipFormSource);

/**
 * 調整行の 5円取整が「黙って打った額を変える」形にならないことを守る。
 *
 * <p>大王の裁定 2026-09-16 で調整行も 5円取整を通すことになった。つまり
 * <b>3,003 円と打つと 3,000 円になる</b>。運賃やダスト費は端数の出る実費なので、
 * 画面が名乗らなければ「実費と伝票がずれた理由」が現場の誰にも分からない。</p>
 *
 * <p>⚠️ これは<b>接線の見張り</b>であって振る舞いの検査ではない。
 * toast が実際に目に見えるかはブラウザで確かめること（この護りは
 * 「呼び出しが消えていない」までしか言えない）。</p>
 */
describe('調整行の5円取整は画面で名乗る（接線の見張り）', () => {
  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    expect(SlipFormSource.length).toBeGreaterThan(10000);
    // コメントを剥いでも残る＝本文に実在することの陽性対照
    expect(CODE).toContain('commitAmountDraft');
    expect(CODE).toContain('nothingToDeriveFrom');
  });

  it('調整行の書き込みは口径（roundAdjustmentAmount）を通る', () => {
    expect(CODE).toContain('roundAdjustmentAmount');
    // 素通しで書いていた頃の形が残っていないこと
    expect(CODE).not.toContain('{ amount: String(target) }');
  });

  it('額が変わったときだけ画面で名乗る', () => {
    expect(CODE).toContain('slip.toast.adjustmentRoundedToFive');
    // 「変わったときだけ」= 比較を挟んでいること（毎回出すと入力のたびに騒がしい）
    expect(CODE).toMatch(/roundedAdjustment\s*!==\s*target/);
  });

  it('三言語とも文言があり、変換前後の額を出す', () => {
    for (const [name, dict] of [['ja', jaJP], ['zh', zhCN], ['en', enUS]] as const) {
      const msg = (dict as Record<string, string>)['slip.toast.adjustmentRoundedToFive'];
      expect(msg, `${name} の文言が無い`).toBeTruthy();
      expect(msg, `${name}: 変換前の額 {from} が無い`).toContain('{from}');
      expect(msg, `${name}: 変換後の額 {to} が無い`).toContain('{to}');

      // 実務で多いのは運賃・ダスト費の「控除」＝負の額。floor は −∞ 方向なので
      // −3,003 → −3,005 と絶対値が増える。「切り捨て／舍／truncate」はゼロ方向を
      // 指す語なので、この画面では字面が事実と逆になる（2026-09-16 に実画面で確認）。
      for (const wrong of ['切り捨て', '切捨', '舍', 'truncat']) {
        expect(msg.toLowerCase(), `${name}: 「${wrong}」はゼロ方向の語。負の控除行で逆の意味になる`)
          .not.toContain(wrong.toLowerCase());
      }
    }
  });
});

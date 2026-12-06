import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import chipSrc from '../components/SlipDeductionChip.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 情報未提供の差し引き（扣税）の<b>結線</b>の守衛。
 *
 * <p>「幾ら引くか」「誰に出すか」は `transitionalDeduction.test.ts` が固定し、
 * 小札の描画と操作は `SlipDeductionChip.render.test.tsx` が固定している。
 * ここが見るのは<b>間の配線</b> —— 純関数を作っても誰も呼ばなければ機能は一度も起きない
 *（この窓が便6 で踏んだ形。例外もテスト失敗も出ない）。</p>
 *
 * <p>⚠️ この手の守衛は「材料が空」「コメント除去がコードごと食う」で静かに空転するので、
 * `sourceMaterialProblems` を先に通し、肯定の断言も置く。</p>
 */

const FILES: ReadonlyArray<[string, string]> = [
  ['SlipForm.tsx', slipFormSrc],
  ['NewSlip.tsx', newSlipSrc],
  ['SlipDeductionChip.tsx', chipSrc],
];

describe('扣税の結線', () => {
  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    for (const [name, src] of FILES) {
      expect(sourceMaterialProblems(name, src), name).toEqual([]);
    }
  });

  it('🔴 「出すか」の判断は純関数から来る（JSX に条件を書かない）', () => {
    const code = codeOnly(slipFormSrc);
    // 肯定: 純関数を呼んでいる
    expect(code).toContain('slipDeductionFace(');
    // 否定: 門そのものを画面で組み直していない（組み直すとこの画面には描画テストが無く誰も守れない）
    expect(code).not.toContain('deductionApplies(');
    expect(code).not.toContain('computeTransitionalDeduction(');
    expect(code).not.toContain('deductionReason(');
  });

  it('🔴 小札が実際に画面へ出ていて、押した結果が店へ戻る', () => {
    const code = codeOnly(slipFormSrc);
    expect(code).toContain('<SlipDeductionChip');
    expect(code).toContain('setDeduction(tabId, patch)');
    expect(code).toContain('s.setDeduction');
  });

  it('🔴 保存は「押したか」だけを送る（幾ら引くかは後端が取引日から決め直す）', () => {
    for (const [name, src] of [FILES[0], FILES[1]]) {
      const code = codeOnly(src);
      expect(code, name).toContain('applyTransitionalDeduction: true');
      expect(code, name).toContain('notProvidedReason:');
      // 🔴 <b>額そのものは送らない</b>（日付をまたいだ再保存で画面の古い割合が焼かれる）。
      //    ここは `CreateSlipRequest` に額の欄を作っていないことで型が保証している ——
      //    否定の文字列検査は、注記行の合法な `deductionAmount:` にも当たってしまう
      //    （実際にこの守衛を書いた日に当たった）。
    }
  });

  it('🔴 保存の 4 経路すべてが差し引きの控えを画面へ戻す', () => {
    // 戻さないと、印刷済みの伝票でも小札が「押せる顔」で出続ける（裁定 61-2）
    const calls = (src: string) =>
      (codeOnly(src).match(/savedDeductionSnapshot\(/g) ?? []).length;
    expect(calls(slipFormSrc), 'SlipForm（新規・更新）').toBe(2);
    expect(calls(newSlipSrc), 'NewSlip（保存して閉じる: 新規・更新）').toBe(2);
  });

  it('🔴 固まった伝票では小札が押せない', () => {
    const code = codeOnly(chipSrc);
    expect(code).toContain("const locked = face.tone === 'locked'");
    expect(code).toContain('disabled={locked}');
    // 灰色にするだけでは出口が無い —— 何をすれば変えられるかを必ず名乗る（護りは出口つき）
    expect(code).toContain("t('slip.deduction.locked')");
  });

  it('理由の 2 系統は表から来る（画面で並べ直さない）', () => {
    const code = codeOnly(chipSrc);
    expect(code).toContain('CUSTOMER_SIDE_REASONS');
    expect(code).toContain('SHOP_SIDE_REASONS');
    // 既定の向きも純関数が決める
    expect(code).toContain('isShopSideReason(r)');
  });
});

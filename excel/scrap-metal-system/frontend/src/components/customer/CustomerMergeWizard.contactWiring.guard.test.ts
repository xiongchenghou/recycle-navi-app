import { describe, it, expect } from 'vitest';
import src from './CustomerMergeWizard.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../../utils/testing/sourceGuards';

/**
 * 🔴 <b>主担当が入れ替わったことを、統合したその場で言う（V85）。</b>
 *
 * <p>両社に主担当が居ると、後端は統合先の主担当を残し、統合元の主担当を
 * 「主担当ではない連絡先」へ降ろして移す（`uk_customer_contacts_one_primary`）。
 * 統合先の一覧を開けば「今の主担当」は見えるが、<b>入れ替わったこと</b>は
 * どこにも出ない —— 法人の窓口は主担当の電話に掛けるので、黙って変わるのが一番まずい。</p>
 *
 * <p><b>なぜ純関数テストだけでは足りないか。</b>文言を作る関数
 * （`mergePrimaryContactWarning`）がいくら正しくても、<b>誰も呼ばなければ</b>
 * 例外もテスト失敗も出ないまま、その警告は一度も画面に出ない。
 * このリポジトリで何度も起きている「作った層の最後の 1 ホップが繋がっていない」形なので、
 * 呼び出し点そのものを字面で固定する。</p>
 */

const code = codeOnly(src);

describe('前提: 材料と切り出しが壊れていない', () => {
  it('ソースが読めていて、コメント除去がコードを食っていない', () => {
    expect(sourceMaterialProblems('CustomerMergeWizard.tsx', src)).toEqual([]);
  });

  it('肯定の断言: 既存の残置警告の接線が拾えている（否定断言が空転していない）', () => {
    // 2026-09-17: 純関数が文案を持たなくなり、訳し手 t を受け取る形になった
    expect(code).toContain('mergeLeftBehindWarning(res.data?.movedCounts, t)');
  });
});

describe('🔴 主担当の入れ替わりは統合直後に警告として出す', () => {
  it('統合の結果を渡して呼んでいる（movedCounts を素通りさせない）', () => {
    expect(code).toContain('mergePrimaryContactWarning(res.data?.movedCounts)');
  });

  it('戻り値は toast.warning へ渡す（成功トーストに混ぜない）', () => {
    const slice = sliceAround(code, 'mergePrimaryContactWarning(res.data?.movedCounts)', 80, 200);
    expect(slice).toContain('toast.warning(');
    expect(slice).not.toContain('toast.success(');
  });
});

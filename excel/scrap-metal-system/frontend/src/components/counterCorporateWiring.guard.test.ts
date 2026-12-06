import { describe, it, expect } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';

/**
 * 便5 の接線を<b>源码で</b>釘付けにする。
 *
 * <h2>🔴 なぜ字面を見るのか</h2>
 *
 * <p>ここで守りたいのは「順番」で、<b>壊れても何も赤くならない</b>種類の欠陥だから
 * （他窓の指摘・2026-09-18）。`contactId` が空でも写しは入る —— 例外も失敗も出ず、
 * <b>置き場所だけ</b>が会社の行になる。V109 が解こうとした状態へ静かに戻る。</p>
 *
 * <p>この画面には描画テストが無く（`SlipForm` は 4,000 行超）、
 * この 1 本の呼び出し順を見るためだけに全体を組み上げるのは割に合わない。
 * 同じ作法の先例が `idDocumentSlipWiring.guard.test.ts`。</p>
 */
const code = slipFormSrc
  // コメントの中の文言で当たらないようにする（このリポジトリはコメントに禁止形そのものが書いてある）
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

describe('便5 法人の接線', () => {
  it('🔴 attach-slip の前に、担当者を書いている約束を待つ', () => {
    const link = code.slice(code.indexOf('const linkCounterSignature'));
    const wait = link.indexOf('await corporateWriteRef.current');
    const attach = link.indexOf('attachCounterSlip(');
    expect(wait, '待ちが消えている').toBeGreaterThan(-1);
    expect(attach).toBeGreaterThan(-1);
    expect(wait, '待ちは attach より前に置く').toBeLessThan(attach);
  });

  /* ⚠️ 第 2 引数の綴りまで釘付けにしない（他窓 #185 で `slipId` → `target.slipId` に変わった）。
     守るのは<b>第 3 引数が担当者の id であること</b>だけ —— そこが空だと写しが会社の行に入る。 */
  it('attach-slip は担当者の id を渡す（V109: 写しは人に付く）', () => {
    expect(code).toMatch(/attachCounterSlip\([^)]*collectedContactIdRef\.current\s*\)/);
  });

  it('客が確かめた内容を収めるとき、法人の書き戻しも呼ぶ', () => {
    expect(code).toContain('applyCounterCorporate(');
  });

  it('法人でもPCの担当者選択を受付開始の必須条件に戻さない', () => {
    expect(code).not.toMatch(/if \(isCorporateCounter\) \{ setContactPickerOpen\(true\); return; \}/);
  });
});

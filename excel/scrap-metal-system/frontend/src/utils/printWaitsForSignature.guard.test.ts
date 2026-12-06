import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * 「印刷・出納帳へ記入」で署名の無い紙が出た（2026-09-25 本番 No.100031）形を戻さない。
 *
 * <p>原因: 保存直後の `void linkCounterSignature(...)`（attach-slip）と印刷用 PDF の要求が並行し、
 * PDF が 37ms 先に着いた。直し: 結ぶ入口を `startCounterLink` 1 本に寄せて完了を覚え、
 * `handlePrint` はそれを上限つきで待ってから `printSlipGroup` する。</p>
 *
 * <p>仕入の待ちを形でも固定する。販売の結び付け・PDF順は
 * SlipForm.agentPrint.render.test.tsx の遅延応答テストで確かめる。</p>
 */
function bodyOf(name: string): string {
  const start = slipFormSrc.indexOf(`const ${name} = useCallback(`);
  expect(start, `${name} が見つからない`).toBeGreaterThan(-1);
  const end = slipFormSrc.indexOf('\n  }, [', start);
  return slipFormSrc.slice(start, end);
}

describe('印刷は署名の結び付けを待つ', () => {
  it('結び付けは startCounterLink からしか始めない（直接の void linkCounterSignature が無い）', () => {
    // 注釈の中の `void linkCounterSignature(...)`（逆引用符つき）は数えない —— 実際の呼び出しだけ
    expect(slipFormSrc).not.toMatch(/(?<!`)void\s+linkCounterSignature\(/);
    expect((slipFormSrc.match(/startCounterLink\(/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('handlePrint は printSlipGroup の前に、覚えた結び付けを上限つきで待つ', () => {
    const body = bodyOf('handlePrint');
    // 覚えた完了を変数へ受けてから待つ（待った後に ref が消えても、結果を読めるように）
    // 強制印刷（FORCED_PRINT）だけは署名を結ばない・待たない（大王 2026-10-14「绝对强制」）—— それ以外の条件は変えない
    expect(body).toMatch(/const pendingLink = forced \|\| savedTab\.slipType === 'SALE' \? null : !isReprint && collectedCounterSessionRef\.current\?\.signedAt/);
    expect(body).toContain('startCounterLinkForGroup(groupSlipsOfTab(savedTab)');
    expect(body).toContain(': counterLinkPendingRef.current;');
    const wait = body.indexOf('awaitBounded(pendingLink');
    const print = body.indexOf('printSlipGroup(');
    expect(wait, '待ちが無い').toBeGreaterThan(-1);
    expect(print, 'printSlipGroup が無い').toBeGreaterThan(-1);
    expect(wait, '待ちが printSlipGroup より後ろにある').toBeLessThan(print);
  });

  it('上限を超えた・結び付けが失敗したら画面で言う（黙って署名の無い紙を出さない）', () => {
    const body = bodyOf('handlePrint');
    // 判断は shouldWarnSignatureMissing（単体で固定）。結果（linked）を渡しているか
    expect(body).toMatch(/await pendingLink\.catch\(\(\) => false\)/);
    expect(body).toContain('if (shouldWarnSignatureMissing(waited, linked))');
    const gate = body.slice(body.indexOf("if (shouldWarnSignatureMissing(waited, linked))"), body.indexOf("crumb('print.pdf.begin'"));
    expect(gate).toContain("toast.error(t('slip.print.signatureNotLinkedYet')");
    expect(gate).toContain('return;');
  });

  it('OCR へ渡すとき保存済みの伝票を控えさせる（本番 No.102801：渡す前に保存した伝票へ署名を結べなかった）', () => {
    expect(slipFormSrc).toContain("savedSlipIds: tab?.slipType === 'SALE' ? undefined : groupSlipsOfTab(tab).map(slip => slip.id)");
  });

  it('linkCounterSignature は不一致・明示差替え待ち・失敗で false を返す', () => {
    const body = bodyOf('linkCounterSignature');
    expect(body).toMatch(/Promise<boolean>/);
    const catchPart = body.slice(body.indexOf('} catch (e) {'));
    expect(catchPart).toContain('if (saleSessionId)');
    expect(catchPart).toContain("code === 'COUNTER_VISIT_VERIFICATION_REPLACEMENT_REQUIRED'");
    expect(catchPart).toMatch(/setVerificationReplacement\([\s\S]*?return false;/);
    expect(catchPart).toMatch(/if \(isCounterIdentityMismatch\(e\)\)[\s\S]*?return false;/);
    expect(catchPart.trim()).toMatch(/return false;\s*}\s*$/);
    expect(catchPart).not.toMatch(/return true;/);
  });
});

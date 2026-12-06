import { describe, it, expect } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';
import { codeOnly, sliceAround } from '../utils/testing/sourceGuards';

/**
 * 証件優先（大王 2026-09-27 00:4x・裁定表 #352）の前端の結線を字面で固定する。
 * 判断は純関数（counterChanges / counterVerifiedOtherExit）の単体試験。ここは「呼ばれているか」だけ。
 */
const code = codeOnly(slipFormSrc);

describe('証明書優先の結線', () => {
  it('① 保存の結び付けの返り（transcribed）を画面へ出す —— 何も選ばせない', () => {
    const link = sliceAround(code, 'const linkCounterSignature', 0, 4000);
    expect(link).toContain('attachCounterSlip(');                      // 陽性対照
    expect(link).toContain('showCounterTranscribed(res.transcribed)');
    expect(code).toContain('applyTranscribedToChanges(');
  });

  it('① 護欄で止めた便は既存のカードの「保存で更新」を片付ける（新しいカードと正反対を言わない）', () => {
    const link = sliceAround(code, 'const linkCounterSignature', 0, 4000);
    expect(link).toContain('if (res.autofillHeld) setCounterChanges(changesAfterAutofillHeld)');
  });

  it('① C4 の「証明書のお名前に替えますか」は戻さない', () => {
    expect(code).not.toContain('nameReplaceOffer');
    expect(code).not.toContain('slip.nameReplace.');
    expect(code).not.toContain('transcribeAsDeclared(');
  });

  it('① カードは「保存で証明書の内容に更新」を言える材料を受け取る', () => {
    const writes = sliceAround(code, 'const applyCounterCollectedWrites', 0, 3000);
    expect(writes).toContain('autoFromId: counterAutoTranscribeApplies(');
  });

  it('② 手選び ≠ 証明書の人 → 証明書の方へ替え、同じ書き戻しをその人へやり直す', () => {
    const mark = sliceAround(code, 'const markCounterVerifiedOther', 0, 2000);
    expect(mark).toContain('await selectCustomerRef.current?.(customer)');
    expect(mark).toContain('setVerifiedSwitch(');
    const writes = sliceAround(code, 'const applyCounterCollectedWrites', 0, 1800);
    expect(writes).toContain('if (!await markCounterVerifiedOther(verifiedOther, s.id)) throw');
    expect(writes.indexOf('await markCounterVerifiedOther(')).toBeLessThan(writes.indexOf('applyCounterDeclaredFill('));
  });

  it('② 替えられないとき（顧客が引けない）は従来の赤帯で止まる —— G6 の保険も残る', () => {
    const mark = sliceAround(code, 'const markCounterVerifiedOther', 0, 2000);
    expect(mark).toContain("markError(tabId, t('slip.customerIdentity.counterVerifiedOther'");
    expect(code).toMatch(/counterSessionId:\s*savedProfileId\s*\?\?\s*counterSessionIdForSave\(fresh,\s*currentTab,\s*collectedCounterSessionIdRef\.current\)/);
    expect(code).toContain('const saveVerifiedOther = counterIdentityMismatchVerifiedId(err);');
    expect(code).toContain('await markCounterVerifiedOther(saveVerifiedOther)');
  });

  it('G6 接線の変異対照: fallbackを落とす保存要求は通さない', () => {
    const request = /counterSessionId:\s*savedProfileId\s*\?\?\s*counterSessionIdForSave\(fresh,\s*currentTab,\s*collectedCounterSessionIdRef\.current\)/;
    expect(code).toMatch(request);
    expect(code.replace(request, 'counterSessionId: savedProfileId')).not.toMatch(request);
  });

  /* A 審査 #310 の非阻断意見（0 経由 09-27）: 前回の出口の状態が次の保存へ残らない */
  it('保存の頭で「証明書と別人」の出口を消してから検査を始める', () => {
    const save = sliceAround(code, 'const performSave = useCallback((): Promise<boolean> => {', 0, 3000);
    const clear = save.indexOf('setVerifiedOtherExit(null)');
    const firstCheck = save.indexOf('hasInvalidPlateEditor(tabId)');
    expect(firstCheck, '陽性対照: 保存の最初の検査が見つからない').toBeGreaterThan(-1);
    expect(clear).toBeGreaterThan(-1);
    expect(clear).toBeLessThan(firstCheck);
  });
});

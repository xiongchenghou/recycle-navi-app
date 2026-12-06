import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import printPdfSrc from './printPdf.ts?raw';
import slipApiSrc from '../api/slips.ts?raw';
import { PRINT_PDF_TIMEOUT_MS } from './printPdf';

/**
 * 🔴 開単の印刷の「失敗の道」（/evolve 段 1・2026-11-12）が画面に<b>つながっている</b>こと。
 *
 * <p>判断は純関数（`utils/printFailure.ts`・試験は printFailure.test.ts）。ここは配線だけ:
 * 受付の段の失敗は赤い強制印刷を出す（A1）・宛先が変わっていたら回数も iPad も触る前に断る（A6）・
 * 確認の窓が黙って消えない（A6）・強制印刷が黙って戻らない（A3）。受付を読む段の失敗は実機の受付の流れでしか起きず、
 * 描画試験で組むと受付・署名・回収の mock が 3 つ要る —— 配線は文字で、判断は純関数で守る。</p>
 */
function callbackBody(name: string): string {
  const start = slipFormSrc.indexOf(`const ${name} = useCallback(`);
  expect(start, `${name} が見つからない`).toBeGreaterThan(-1);
  return slipFormSrc.slice(start, slipFormSrc.indexOf('\n  }, [', start));
}

describe('印刷の失敗の道の配線', () => {
  it('🔴 A1: PDF を取りに行く前は受付の段。落ちたら純関数の判断で赤い強制印刷を出す（裁定 92）', () => {
    const print = callbackBody('handlePrint');
    const stage = print.indexOf("let failStage: PrintFailureStage = 'reception';");
    const output = print.indexOf("failStage = 'output';");
    expect(stage).toBeGreaterThan(-1);
    expect(output).toBeGreaterThan(print.indexOf('if (refuseStrandedSignature()) return;'));
    expect(output).toBeLessThan(print.indexOf('printSlipGroup('));
    expect(print).toContain('printFailureNotice(err, { stage: failStage, forced }, t)');
    expect(print).toContain('if (notice.offerForce && ownsOrder()) setForcePrintBlocked(true);');
    expect(print).toContain("getPcTrace(pcTraceKeyRef.current)?.block('PRINT', notice.traceKey);");
    // 「PDF生成に失敗しました」で全部を呑まない（A5）
    expect(print).not.toContain("getApiErrorMessage(err, t('slip.print.pdfFailed'))");
  });

  it('🔴 A3: 受付の読み込みと記録には待ちの上限を付ける', () => {
    const print = callbackBody('handlePrint');
    expect(print.match(/await getCounterSession\(sessionId, PRINT_RECEPTION_TIMEOUT_MS\)/g)).toHaveLength(2);
    expect(print).not.toMatch(/await getCounterSession\(sessionId\)/);
    const success = callbackBody('handlePrintConfirmSuccess');
    expect(success).toContain('slipApi.markPrinted(slipId, undefined, undefined, undefined, PRINT_MARK_TIMEOUT_MS)');
  });

  it('🔴 A3: 束の PDF を取る要求にも待ちの上限（45 秒）が渡り、axios の timeout になる', () => {
    // axios の既定は無期限。上限が外れると、応答が来ない日に印刷釦も強制印刷も灰色のまま戻らない（A 審 #1604 の残り）
    expect(PRINT_PDF_TIMEOUT_MS).toBe(45_000);
    const start = printPdfSrc.indexOf('export async function printSlipGroup(');
    expect(start, 'printSlipGroup が見つからない').toBeGreaterThan(-1);
    const group = printPdfSrc.slice(start, printPdfSrc.indexOf('\n}\n', start));
    expect(group).toContain('slipApi.printPdfGroup(slipId, opts.reprint ?? false, PRINT_PDF_TIMEOUT_MS)');
    const api = slipApiSrc.slice(slipApiSrc.indexOf('printPdfGroup:'), slipApiSrc.indexOf('printResult:'));
    expect(api).toContain('timeoutMs?: number');
    expect(api).toContain('timeout: timeoutMs');
  });

  it('🔴 A3: 強制印刷は前の印刷が走っていても黙って戻らない', () => {
    const force = callbackBody('runForcePrint');
    expect(force).toContain("if (printInFlightRef.current) { toast.info(t('slip.print.forceBusy')");
  });

  it('🔴 A6: 宛先の確認は印刷回数・客の iPad を閉じるより前', () => {
    const body = callbackBody('handlePrintConfirmWithActions');
    const owns = body.indexOf('if (!printConfirmOwnershipRef.current?.())');
    expect(owns).toBeGreaterThan(-1);
    expect(owns).toBeLessThan(body.indexOf('updateActionsDoneWithoutDirty('));
    expect(owns).toBeLessThan(body.indexOf('closeCounterIpad('));
  });

  it('🔴 A6: 宛先が変わって確認の窓を閉じるときは黙らない', () => {
    const start = slipFormSrc.indexOf('// 古い紙の確認は新客の操作を占有しない。');
    const effect = slipFormSrc.slice(start, slipFormSrc.indexOf('\n  }, [', start));
    expect(effect).toContain("toast.warning(t('slip.print.confirmDropped')");
    expect(effect.indexOf("toast.warning(t('slip.print.confirmDropped')")).toBeLessThan(effect.indexOf('setPrintConfirmSlipId(null);'));
  });
});

import { describe, expect, it } from 'vitest';
import src from './SlipForm.tsx?raw';

/** 拆単 B2 の印刷の接線（裁定 194〔仮番〕）。SlipForm は描画テストで届かないので文字列で守る */
describe('SlipForm の拆単の印刷', () => {
  it('母数: SlipForm を読めている', () => {
    expect(src.length).toBeGreaterThan(100_000);
  });

  it('🔴 印刷の釦を灰色にしない（署名待ちの間は canPrint に関わらず押せて、押して札）', () => {
    expect(src).toContain('disabled={(!canPrint && !splitPrintHold)');
  });

  it('🔴 保存の前に札を出す（連打の途中は通す）', () => {
    const start = src.indexOf('const handleExecuteActions');
    expect(start).toBeGreaterThan(0);
    const body = src.slice(start, start + 2500);
    expect(body).toContain('effectiveFlags.doPrint && !splitChainRunningRef.current');
    expect(body).toContain("plan.kind === 'wait'");
    expect(body.indexOf("plan.kind === 'wait'")).toBeLessThan(body.indexOf('return;', body.indexOf("plan.kind === 'wait'")));
  });

  it('🔴 連打は「刷れましたか」の後始末と出納帳の窓が終わるまで次へ進まない（Chrome は続けて開く印刷窓を飲む）', () => {
    expect(src).toContain('setPrintConfirmSettling(true)');
    expect(src).toContain('finally(() => setPrintConfirmSettling(false))');
    const busy = src.slice(src.indexOf('const splitChainBusy'), src.indexOf('const splitChainBusy') + 400);
    expect(busy).toContain('printConfirmSettling');
  });

  it('🔴 連打の途中はチェックを既定へ戻さない・組の最後に刷れた時だけ戻す（Codex #1321: 2 枚目から切った通知が飛ぶ）', () => {
    expect(src).toContain('if (!splitChainHolds(useSlipTabStore.getState().splitPrintChain, tabId)) actionFlags.reset();');
    expect(src.match(/actionFlags\.reset\(\)/g) ?? []).toHaveLength(1);
    const end = src.slice(src.indexOf("if (splitChainPhase !== 'ran' || splitChainBusy) return;"), src.indexOf("if (splitChainPhase !== 'ran' || splitChainBusy) return;") + 300);
    expect(end).toContain('splitChainPrintedRef.current && rest.length === 0) useSlipActionStore.getState().reset()');
  });

  it('🔴 取引区分の確認中と確認後の保存中は組を止めない（Codex #1321: 1 枚だけ刷って残りが消える）', () => {
    const busy = src.slice(src.indexOf('const splitChainBusy'), src.indexOf('const splitChainBusy') + 400);
    expect(busy).toContain('slipTypeConfirm !== null');
    expect(busy).toContain('saveConfirmResuming');
    const confirm = src.slice(src.indexOf('setSaveConfirmResuming(true)'), src.indexOf('setSaveConfirmResuming(true)') + 400);
    expect(confirm).toContain('opts?.resume?.()');
    expect(confirm).toContain('finally(() => setSaveConfirmResuming(false))');
  });

  it('🔴 札が残りのタブにも出ないよう、開いているタブだけが描く', () => {
    expect(src).toContain('isActive && splitPrintCardOpen && <SlipSplitPrintCard');
  });

  it('🔴 字が変わっても幅を変えない（111）: まとまりの間は両方の字の幅を確保する', () => {
    expect(src).toContain("invisible col-start-1 row-start-1\">{t('slip.split.print.label', { n: splitGroupSize })}");
    expect(src).toContain('invisible col-start-1 row-start-1">{actionPresentation.primaryLabelKeys');
  });
});

import { describe, expect, it } from 'vitest';
import slipForm from '../components/SlipForm.tsx?raw';
import tabletPage from '../pages/CounterTabletPage.tsx?raw';
import saleFace from '../components/counter/SaleDetailsFace.tsx?raw';

/**
 * 明細の撤回（大王 2026-11-25「D 确认前随时撤回（推荐）」）の接線。判断は utils の純関数が持ち、
 * ここは「画面がそれを呼んでいるか」だけを釘付けする（SlipForm・iPad 頁には描画テストが無い）。
 */
describe('明細の撤回の接線', () => {
  it('読めている（空振りで全部緑にならない）', () => {
    expect(slipForm.length).toBeGreaterThan(100_000);
    expect(tabletPage.length).toBeGreaterThan(10_000);
    expect(saleFace.length).toBeGreaterThan(1_000);
  });

  it('PC: 送る釦へ撤回の口と「表のタブか」を渡す', () => {
    expect(slipForm).toMatch(/onWithdraw=\{withdrawCounterDetailsHere\}/);
    expect(slipForm).toMatch(/<PushDetailsButton[\s\S]{0,1500}active=\{isActive\}/);
  });

  it('PC: 刷った紙が古くなったら印刷の行に「破棄」を出す（錠の掛かった伝票でも）', () => {
    expect(slipForm).toMatch(/const printedPaperStale = counterPrintedPaperStale\(/);
    expect(slipForm).toMatch(/\(!isLocked \|\| printLoading \|\| printedPaperStale \|\|/);
    expect(slipForm).toMatch(/printedPaperStale \? \(\s*(?:\/\*[^*]*\*\/\s*)?<span[^>]*data-testid="print-cue-discard"[^>]*>\{t\(.slip\.printCue\.discardPaper.\)\}/);
  });

  it('PC: 販売の自動送信は撤回の後は手を止めて待つ', () => {
    expect(slipForm).toMatch(/withdrawn: Boolean\(saleAutoPushLive\?\.details\?\.withdrawnRev\)/);
  });

  it('iPad: 買取の明細の顔と販売の顔が撤回中を知る', () => {
    expect(tabletPage).toMatch(/<DetailsFace[\s\S]{0,1200}withdrawn=\{Boolean\(display\.details\?\.withdrawnRev\)\}/);
    expect(saleFace).toMatch(/const withdrawn = Boolean\(display\.details\?\.withdrawnRev\)/);
  });
});

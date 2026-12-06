import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';

/**
 * 伝票を確定する経路は「保存ボタン / Ctrl+S」(SlipForm) と
 * 「保存して閉じる」(NewSlip) の 2 本ある。
 * かつて下書きの片付けは前者にベタ書きされているだけで、後者には無かった。
 * 残った下書きを開き直すと同じ取引に 2 枚目の伝票番号が振られる（FE-2）。
 *
 * jsdom を持たないためコンポーネントを描画して検証できない。
 * せめて「2つの経路が再び別々の実装に分かれていないこと」だけはソースで固定する。
 */
describe('伝票確定経路の下書き片付けは1箇所に集約されている', () => {
  it('SlipForm と NewSlip はどちらも discardServerDraft を呼ぶ', () => {
    expect(slipFormSrc).toContain('discardServerDraft(');
    expect(newSlipSrc).toContain('discardServerDraft(');
  });

  it('確定経路は下書き削除 API を直接呼ばない（片付けが2箇所に増えない）', () => {
    expect(slipFormSrc).not.toContain('slipDraftApi.remove');
    expect(newSlipSrc).not.toContain('slipDraftApi.remove');
  });
});

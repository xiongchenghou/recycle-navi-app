import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 「⏸ 第2回待ち」のタブから伝票を作る保存（総司令 10-24 ②・A 審査 #1088）を字面で固定する。
 * SlipForm の保存は描画テストで通せないので、後端の 409 で断る口へ繋がっていることだけを守る:
 * ① 初めの伝票の作成に元の下書きと持ち主の印を載せる（後端は伝票済み・別の PC が取った待ちを断る）
 * ② 断られたらタブを読み取り専用にする（印刷・保存の釦を押させない）
 */
const src = codeOnly(SlipFormSource);

describe('待ちのタブから作る伝票', () => {
  it('作成に元の下書きと持ち主の印を載せる', () => {
    expect(src).toMatch(/slipApi\.create\(\{[\s\S]{0,200}sourceDraftId: currentTab\.serverDraftId, sourceHolderToken: currentTab\.holderToken/);
  });
  it('後端に断られたらタブを読み取り専用にして止める', () => {
    expect(src).toMatch(/if \(markMovedIfSo\(tabId, err\)\) \{[\s\S]{0,120}return false;/);
  });
});

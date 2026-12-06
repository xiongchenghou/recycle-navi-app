import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * BOARD #40: 受付条の 3 つの操作（OCR へ渡す・身分証が出せない・閉じる）が<b>同じ判断</b>（counterSlipFinished）を見る。
 * 開単頁は描画テストが薄いので、渡し忘れを字面で止める。
 */
describe('開単頁: 伝票が済んだかを受付条の両方へ渡す', () => {
  const code = codeOnly(SlipFormSource);
  it('「OCR へ渡す」の門へ', () => {
    expect(code).toMatch(/slipFinished: tab \? counterSlipFinished\(getVisualState\(tab\)\) : false/);
  });
  it('受付条（閉じる・身分証が出せない）へ', () => {
    expect(code).toMatch(/<CounterSessionStrip[\s\S]*?slipFinished=\{counterSlipFinished\(visualState\)\}/);
  });
});

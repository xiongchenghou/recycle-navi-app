import { describe, expect, it } from 'vitest';
import slipForm from './SlipForm.tsx?raw';
import button from './counter/CounterHandoffButton.tsx?raw';

/** 🔴 送り先がテストの iPad なら「OCR へ渡す」が名乗る（A の査読 #361）。純関数は counterStrip.test が持つ。ここは接線だけ */
describe('「OCR へ渡す」のテスト表示の接線', () => {
  it('SlipForm が店の dispatch.testMode を判断へ渡す', () => {
    expect(slipForm).toContain('s.dispatch?.testMode');
    // まだ選んでいなければ、選ぶ枠に並ぶ平板の印で名乗る（大王 2026-10-19 草稿）
    expect(slipForm).toContain('s.candidates[0]?.testMode');
    expect(slipForm).toContain('testMode: counterDispatchDeviceId != null ? counterDispatchTestMode : counterPickTestMode');
  });
  it('釦が entry.testMode で「テスト」を出す', () => {
    expect(button).toContain('entry.testMode &&');
    expect(button).toContain("t('counter.testBadge')");
  });
});

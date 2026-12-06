import { describe, it, expect } from 'vitest';
import { shouldWarnSignatureMissing } from './printSignatureWait';

describe('shouldWarnSignatureMissing — 署名の無い紙が出うるときだけ「再印刷」を言う', () => {
  it('上限に達した（結び付けがまだ終わっていない）なら言う', () => {
    expect(shouldWarnSignatureMissing('timeout', undefined)).toBe(true);
  });
  it('🔴 結び付けが失敗して終わった（attach-slip が断った・落ちた）なら言う', () => {
    expect(shouldWarnSignatureMissing('done', false)).toBe(true);
  });
  it('結び付けが済んだ・待つものが無かったなら言わない', () => {
    expect(shouldWarnSignatureMissing('done', true)).toBe(false);
    expect(shouldWarnSignatureMissing('none', undefined)).toBe(false);
  });
});

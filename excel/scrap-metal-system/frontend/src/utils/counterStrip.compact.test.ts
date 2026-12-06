import { describe, expect, it } from 'vitest';
import { compactCounterDetails } from './counterStrip';

describe('compact counter details never hide an unresolved operator decision', () => {
  const ordinary = { compact: true, managementOnly: false, stranded: false, candidateCount: 0, legacyCount: 0 };
  it('collapses ordinary details only when requested', () => {
    expect(compactCounterDetails(ordinary)).toBe(true);
    expect(compactCounterDetails({ ...ordinary, compact: false })).toBe(false);
  });
  it.each([
    { managementOnly: true }, { stranded: true }, { candidateCount: 2 },
    { legacyCount: 1 }, { identityTone: 'ask' },
    // v3.2 T3a: 帯の知らせ（②④⑤⑥）も畳まない —— 一行で知らせるはずの物が釦の奥に隠れていた（実ブラウザで発見）
    { noticeCount: 1 },
  ])('keeps the warning/decision visible: %j', warning => {
    expect(compactCounterDetails({ ...ordinary, ...warning })).toBe(false);
  });
});

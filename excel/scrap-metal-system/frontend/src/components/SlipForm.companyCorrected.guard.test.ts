import { describe, expect, it } from 'vitest';
import source from './SlipForm.tsx?raw';

/**
 * 🔴 開単頁の会社名の横の小字「お客様が訂正」（大王 2026-10-18 草稿 v2）。判断は `correctedCompanyFor`（保存後は出さない・
 * このタブの受付だけ）—— ここは SlipForm がそれを device-state の札から呼び、会社名の欄の中に描いていることだけを固定する。
 */
describe('SlipForm: お客様が訂正の小字の接線', () => {
  it('device-state の companyChecks と今のタブで判断し、旧名は hover（title）に出す', () => {
    expect(source.length).toBeGreaterThan(100_000);
    expect(source).toContain('useCounterDeviceStore((s) => s.state?.companyChecks)');
    expect(source).toContain('correctedCompanyFor(counterCompanyChecks, tab)');
    const at = source.indexOf('data-testid="slip-company-corrected"');
    expect(at).toBeGreaterThan(0);
    const block = source.slice(source.lastIndexOf('{customerCorrected && (', at), at);
    expect(block).toContain("t('counterCompanyPc.correctedTitle', { old: customerCorrected.oldName })");
    // 会社名の欄（nameFieldRef）の中にある —— 行を増やさない
    expect(source.slice(source.lastIndexOf('ref={nameFieldRef}', at), at)).not.toContain('</div>');
  });
});

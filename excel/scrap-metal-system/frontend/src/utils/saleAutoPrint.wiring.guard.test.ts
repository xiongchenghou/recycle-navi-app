import { describe, expect, it } from 'vitest';
import slipForm from '../components/SlipForm.tsx?raw';

/**
 * 販売の自動印刷の接線（大王 2026-11-25「销售时，客户在OCR上签字后…应该是自动打印啊」）。
 * 純関数（autoPrintIdentity・counterAutoPrintPreparationIdentity・printCue）が販売を通しても、
 * SlipForm が受付を渡さなければ何も起きない —— 2026-10-01〜11-25 はこの 1 行が販売だけ null を渡していた。
 */
describe('SlipForm の自動印刷の接線', () => {
  it('母数: SlipForm を読めている', () => {
    expect(slipForm.length).toBeGreaterThan(400_000);
    expect(slipForm.match(/autoPrintIdentity\(\{/g)).toHaveLength(1);
    expect(slipForm.match(/counterAutoPrintPreparationIdentity\(\{/g)).toHaveLength(1);
  });
  it('🔴 自動印刷へ渡す受付は販売でも空にしない・種別が伝票と同じ受付だけ', () => {
    expect(slipForm).toMatch(/autoPrintIdentity\(\{[\s\S]{0,400}session: printSessionOfType\(confirmedReceiptForPrintRef\.current, tab\?\.slipType\)/);
    expect(slipForm).not.toMatch(/session: tab\?\.slipType === 'SALE' \? null/);
  });
  it('準備には伝票の種別を渡す', () => {
    expect(slipForm).toMatch(/counterAutoPrintPreparationIdentity\(\{\s*slipType: tab\?\.slipType,/);
  });
  it('合図の「自動で印刷しています」を買取だけに絞らない', () => {
    expect(slipForm).toMatch(/autoPrint: autoPrintOn && isActive && !autoAttemptedForCue,/);
  });
});

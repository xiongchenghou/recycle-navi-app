import { describe, expect, it } from 'vitest';
import { SALE_AUTO_PUSH_IDLE_MS, saleAutoPushDelay } from './counterSaleAutoPush';

const base = {
  slipType: 'SALE' as const,
  sessionId: 's1',
  canPush: true,
  managementOnly: false,
  gateReady: true,
  sentRevision: null as string | null,
  currentRevision: 'r1',
  attempted: null as { sessionId: string; revision: string } | null,
};

describe('販売の明細は OCR 送信と同時に送り、直したら手を止めて送り直す（大王 2026-10-14）', () => {
  it('まだ一度も送っていなければすぐ送る（OCR 送信の直後）', () => {
    expect(saleAutoPushDelay(base)).toBe(0);
  });

  it('送った後に直したら、手を止めて 2 秒で送り直す', () => {
    expect(saleAutoPushDelay({ ...base, sentRevision: 'r0' })).toBe(SALE_AUTO_PUSH_IDLE_MS);
    expect(SALE_AUTO_PUSH_IDLE_MS).toBe(2000);
  });

  it('いまの明細を送ってあれば何もしない', () => {
    expect(saleAutoPushDelay({ ...base, sentRevision: 'r1' })).toBeNull();
  });

  it('同じ受付・同じ版を一度試したら、失敗しても繰り返さない（人が釦で送り直す）', () => {
    expect(saleAutoPushDelay({ ...base, attempted: { sessionId: 's1', revision: 'r1' } })).toBeNull();
    expect(saleAutoPushDelay({ ...base, attempted: { sessionId: 's0', revision: 'r1' } })).toBe(0);
  });

  it('買取は自動で送らない（09-27 の裁定はそのまま）', () => {
    expect(saleAutoPushDelay({ ...base, slipType: 'PURCHASE' })).toBeNull();
  });

  it('見せる明細が無い・受付が送れない状態・隔離された受付では送らない', () => {
    expect(saleAutoPushDelay({ ...base, gateReady: false })).toBeNull();
    expect(saleAutoPushDelay({ ...base, canPush: false })).toBeNull();
    expect(saleAutoPushDelay({ ...base, managementOnly: true })).toBeNull();
    expect(saleAutoPushDelay({ ...base, sessionId: null })).toBeNull();
  });
});

describe('明細の撤回の後（大王 2026-11-25「D 确认前随时撤回」）', () => {
  it('撤回した直後は「まだ送っていない」でもすぐには送らず、手を止めて 2 秒（直している最中に iPad へ出さない）', () => {
    expect(saleAutoPushDelay({ ...base, withdrawn: true })).toBe(SALE_AUTO_PUSH_IDLE_MS);
  });
  it('撤回した版のまま何も直していなければ送り直さない（試した版＝いまの版）', () => {
    expect(saleAutoPushDelay({ ...base, withdrawn: true, attempted: { sessionId: 's1', revision: 'r1' } })).toBeNull();
  });
});

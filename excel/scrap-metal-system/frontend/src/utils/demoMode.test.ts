import { describe, expect, it } from 'vitest';
import { canDemoTestScan, canSeeDemoReset, demoResetLines, demoSkipsPinPrompt, parseDemoStatus, pinSetupStep } from './demoMode';

describe('演示套件の判断（本番は全部「出さない」）', () => {
  it('公開口は demoMode が true のときだけデモ。形が違えば本番扱い', () => {
    expect(parseDemoStatus({ demoMode: true })).toBe(true);
    expect(parseDemoStatus({ demoMode: false })).toBe(false);
    expect(parseDemoStatus({ demoMode: 'true' })).toBe(false);
    expect(parseDemoStatus(null)).toBe(false);
    expect(parseDemoStatus('<!doctype html>')).toBe(false);
  });

  it('デモをリセットはデモ環境の管理者だけ', () => {
    expect(canSeeDemoReset(true, 'ADMIN')).toBe(true);
    expect(canSeeDemoReset(true, 'OPERATOR')).toBe(false);
    expect(canSeeDemoReset(false, 'ADMIN')).toBe(false);
    expect(canSeeDemoReset(true, null)).toBe(false);
  });

  it('仮スキャンはデモ環境で受付が走っているときだけ', () => {
    expect(canDemoTestScan(true, 'b6f1c7a0-0000-4000-8000-000000000001')).toBe(true);
    expect(canDemoTestScan(true, null)).toBe(false);
    expect(canDemoTestScan(true, '')).toBe(false);
    expect(canDemoTestScan(false, 'b6f1c7a0-0000-4000-8000-000000000001')).toBe(false);
  });

  it('確認の窓は 3 行を決まった順で・0 も出す・負や小数は丸める', () => {
    expect(demoResetLines({ slips: 6, idDocuments: 4, customers: 3 })).toEqual([
      { key: 'demo.reset.slips', count: 6 },
      { key: 'demo.reset.docs', count: 4 },
      { key: 'demo.reset.customers', count: 3 },
    ]);
    expect(demoResetLines({ slips: 0, idDocuments: -1, customers: 2.7 }).map(l => l.count)).toEqual([0, 0, 2]);
  });

  it('PIN の強制設定: 本番は従来どおり /set-pin・デモだけ送らない・答え待ちは描かない', () => {
    expect(pinSetupStep(false, false, false)).toBe('set-pin');
    expect(pinSetupStep(false, false, true)).toBe('skip');
    expect(pinSetupStep(false, false, null)).toBe('wait');
    // PIN を持つ人・停止中は対象外（デモか否かを待たない）
    expect(pinSetupStep(true, false, null)).toBeNull();
    expect(pinSetupStep(true, false, false)).toBeNull();
    expect(pinSetupStep(false, true, false)).toBeNull();
  });

  it('デモで PIN を持たない人だけ守る画面でも聞かない・本番は常に聞く', () => {
    expect(demoSkipsPinPrompt(false, true)).toBe(true);
    expect(demoSkipsPinPrompt(true, true)).toBe(false);
    expect(demoSkipsPinPrompt(false, false)).toBe(false);
    expect(demoSkipsPinPrompt(false, null)).toBe(false);
  });
});

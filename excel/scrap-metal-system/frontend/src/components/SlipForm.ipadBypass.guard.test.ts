import { describe, expect, it } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';

/**
 * 「iPad が使えないので署名なしで進める」の開単頁側の結線（総司令 2026-10-06）。SlipForm は描画テストの無い巨大画面なので、
 * 結線の取り違えを原文で見張る（変異テストで赤くなることを確認済み）。
 */
const around = (marker: string, len = 900) => {
  const i = slipFormSrc.indexOf(marker);
  expect(i, marker).toBeGreaterThan(-1);
  return slipFormSrc.slice(i, i + len);
};

describe('SlipForm: iPad 不可の記録の結線', () => {
  it('保存前に押されたときだけ控える（受付条が slipRecorded=false と言ったとき）', () => {
    const block = around('onIpadBypassed={');
    expect(block).toContain('if (!info.slipRecorded) ipadBypassPendingRef.current = { reason: info.reason, note: info.note }');
  });

  it('伝票が保存されたら（savedSlipId が付いたら）控えを伝票の監査ログへ送り、成功したら控えを消す・失敗したら残す', () => {
    const block = around('const savedSlipIdForBypass');
    expect(block).toContain('recordIpadUnavailableForSlip(savedSlipIdForBypass, pending.reason, pending.note)');
    expect(block).toContain('ipadBypassPendingRef.current = null;');
    expect(block).toContain('ipadBypassPendingRef.current = pending;');
    expect(block).toContain('[savedSlipIdForBypass]');
  });

  it('同じタブで新しい伝票（resetTabToNew＝counterResetAt が変わる）を始めたら、前の客の控えを捨てる', () => {
    const block = around('const counterResetAtForBypass', 400);
    expect(block).toContain('tab?.counterResetAt');
    expect(block).toContain('ipadBypassPendingRef.current = null');
    expect(block).toContain('[counterResetAtForBypass]');
  });

  it('入口は買取（販売を除く）・受付が無いとき・鍵の掛かった伝票でないときだけ。PC では「更多」の中（高さを増やさない）、手機だけ小リンク', () => {
    const marker = 'data-testid="ipad-bypass-entry"';
    const at = slipFormSrc.indexOf(marker);
    expect(at).toBeGreaterThan(-1);
    const before = slipFormSrc.slice(at - 900, at);
    expect(before).toContain("tab.slipType !== 'SALE'");
    expect(before).toContain('!isLocked');
    expect(before).toContain('counterSession == null');
    // PC の入口は「更多」（ZoneMoreMenu）の中・md 以上だけ（行を足さない）。手機の小リンクは md では隠す
    expect(before).toContain('hidden');
    const menuStart = slipFormSrc.indexOf('<ZoneMoreMenu');
    expect(menuStart).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(menuStart);
    expect(at).toBeLessThan(slipFormSrc.indexOf('</ZoneMoreMenu>'));
    const mobile = slipFormSrc.slice(slipFormSrc.indexOf('data-testid="ipad-bypass-entry-mobile"') - 260, slipFormSrc.indexOf('data-testid="ipad-bypass-entry-mobile"'));
    expect(mobile).toContain('md:hidden');
    expect(around(marker, 400)).toContain('setIpadBypassOpen(true)');
  });

  it('入口の窓: 保存済みなら伝票の監査ログへ直に・未保存なら控えるだけ（無い伝票へ送らない）', () => {
    const block = around('<CounterIpadBypassDialog variant="slip"', 900);
    expect(block).toContain('if (tab.savedSlipId != null)');
    expect(block).toContain('recordIpadUnavailableForSlip(tab.savedSlipId, reason, note)');
    expect(block).toContain('ipadBypassPendingRef.current = { reason, note }');
  });
});

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';
import pickerSrc from './customer/CorporateDriverPicker.tsx?raw';

/**
 * 法人の「以公司名签」（法人快速）の入口の位置と条件。
 * 🔴 位置は大王 2026-10-08 の問答卡（Q-20261008-16・草稿 v2）で更新: 「更多」の中ではなく<b>司機と並べる</b>。
 * 10-07（Q-20261007-22）の「更多の中へ」はこれで置き換わった。条件（法人・販売でない・押せない場合）は変えない。
 */
describe('開単: 法人の「以公司名签」は「本次司机」の中で司機と並べる（Q-20261008-16）', () => {
  it('陽性対照: 原文が読めている', () => {
    expect(slipFormSrc.length).toBeGreaterThan(50_000);
    expect(pickerSrc).toContain('data-testid="corporate-quick-entry"');
  });

  it('「更多」（ZoneMoreMenu）の中には置かない', () => {
    const menuStart = slipFormSrc.indexOf('<ZoneMoreMenu');
    const menuEnd = slipFormSrc.indexOf('</ZoneMoreMenu>');
    expect(menuStart).toBeGreaterThan(-1);
    expect(slipFormSrc.slice(menuStart, menuEnd)).not.toContain('openCorporateQuick');
    expect(slipFormSrc).not.toContain('data-testid="corporate-quick-entry"');
  });

  it('司機の釦・新司機と同じ行に並ぶ（CorporateDriverPicker の中）', () => {
    const quick = pickerSrc.indexOf('data-testid="corporate-quick-entry"');
    expect(pickerSrc.indexOf('data-testid="driver-pick-new"')).toBeLessThan(quick);
    expect(pickerSrc.indexOf('data-testid="driver-pick-manage-all"')).toBeGreaterThan(quick);
  });

  it('出す条件は変わらない: 法人かつ販売でない伝票だけ（販売の受付に署名入口を出さない）', () => {
    const i = slipFormSrc.indexOf('<CorporateDriverPicker');
    expect(i).toBeGreaterThan(-1);
    expect(slipFormSrc.slice(Math.max(0, i - 600), i)).toContain("isCorporateCounter && tab.slipType !== 'SALE'");
  });

  it('押せない条件も変わらない: 準備中・既定の OCR 無し・伝票が確定済み・法人入口が既に使用中（＋明細なし）', () => {
    const i = slipFormSrc.indexOf('<CorporateDriverPicker');
    const tag = slipFormSrc.slice(i, slipFormSrc.indexOf('/>', i));
    for (const cond of ['preparing: counterPreparing', 'deviceReady: !!counterDispatchDeviceId', 'locked: isLocked', 'alreadyQuick: isCorporateQuick(counterSession)']) {
      expect(tag, cond).toContain(cond);
    }
    expect(pickerSrc).toContain('disabled={!quick.enabled || busy}');
  });
});

import { describe, expect, it } from 'vitest';
import type { SlipFormItem, SlipTabState } from '../types';
import { FORCED_PRINT, forcePrintBarHeld, forcePrintDeadEnd, forcePrintNeedsInput, forcedPrintAtMs, forcedPrintNotice, isForcedPrintTab, receptionToEndAfterForcedPrint, shouldOfferForcePrint } from './forcePrint';

const item = { productName: '鉄くず', grossWeight: '100', emptyWeight: '0', dustRate: '0', weightDeduction: '0', unitPrice: '30', amount: '3000' } as SlipFormItem;
const tab = (over: Partial<SlipTabState> = {}): SlipTabState => ({
  id: 't1', plateNo: '1234', customerName: '合成商店', items: [item], isDirty: true, hasError: false,
  slipType: 'PURCHASE', ...over,
} as SlipTabState);
const forcedChoice = { generatedBy: FORCED_PRINT, forcedAt: '2026-10-14T10:42:13.5', forcedBy: '合成担当' } as SlipTabState['transactionProfileChoice'];

describe('shouldOfferForcePrint —— 止められたときだけ（大王 ②「平时不显示」）', () => {
  it('普段（赤帯なし・黙って止めてもいない）は出さない', () => {
    expect(shouldOfferForcePrint(tab(), false)).toBe(false);
  });
  it('赤帯が出ている・黙って止めたときは出す', () => {
    expect(shouldOfferForcePrint(tab({ hasError: true }), false)).toBe(true);
    expect(shouldOfferForcePrint(tab(), true)).toBe(true);
  });
  it('印刷済み・作廃は出さない', () => {
    expect(shouldOfferForcePrint(tab({ hasError: true, savedSlipId: 1, slipStatus: 'PRINTED' }), true)).toBe(false);
    expect(shouldOfferForcePrint(tab({ hasError: true, savedSlipId: 1, slipStatus: 'VOID' }), true)).toBe(false);
  });
  it('品目が無いと刷る物が無いので出さない', () => {
    expect(shouldOfferForcePrint(tab({ hasError: true, items: [] }), true)).toBe(false);
    expect(shouldOfferForcePrint(tab({ hasError: true, items: [], plateNo: '', customerName: '' }), true)).toBe(false);
    expect(shouldOfferForcePrint(null, true)).toBe(false);
  });
  it('🔴 車番・顧客名が空でも釦は出す（灰色で）—— 押せるかは forcePrintNeedsInput', () => {
    expect(shouldOfferForcePrint(tab({ hasError: true, plateNo: '' }), true)).toBe(true);
    expect(shouldOfferForcePrint(tab({ hasError: true, customerName: '' }), true)).toBe(true);
    expect(shouldOfferForcePrint(tab({ hasError: true, plateNo: '', customerName: '' }), true)).toBe(true);
    expect(shouldOfferForcePrint(tab({ plateNo: '', customerName: '' }), false)).toBe(false); // 止められていなければ出さないのは同じ
  });
  it('🔴 車番か顧客名が空（空白だけも）なら押せない。「0」・どんな名前でも埋まっている（大王 10-14「哪怕是0号…哪怕是乱写」）', () => {
    expect(forcePrintNeedsInput(tab())).toBe(false);
    expect(forcePrintNeedsInput(tab({ plateNo: '0', customerName: 'あ' }))).toBe(false);
    expect(forcePrintNeedsInput(tab({ plateNo: '' }))).toBe(true);
    expect(forcePrintNeedsInput(tab({ plateNo: '  ' }))).toBe(true);
    expect(forcePrintNeedsInput(tab({ customerName: '' }))).toBe(true);
    expect(forcePrintNeedsInput(tab({ customerName: '　 ' }))).toBe(true);
    expect(forcePrintNeedsInput(null)).toBe(true);
  });
});

describe('強制印刷の印', () => {
  it('FORCED_PRINT の控えだけを強制印刷と読む（SAVE_FALLBACK 等は違う）', () => {
    expect(isForcedPrintTab(tab({ transactionProfileChoice: forcedChoice }))).toBe(true);
    expect(isForcedPrintTab(tab({ transactionProfileChoice: { ...forcedChoice!, generatedBy: 'SAVE_FALLBACK' } }))).toBe(false);
    expect(isForcedPrintTab(tab())).toBe(false);
  });
  it('右下の一行は JST の時刻（時区を足さない）と担当', () => {
    expect(forcedPrintNotice(tab({ transactionProfileChoice: forcedChoice }))).toEqual({ time: '10:42', by: '合成担当' });
    expect(forcedPrintNotice(tab())).toBeNull();
  });
});

describe('receptionToEndAfterForcedPrint —— 客がまだ OCR にいる受付だけ終わらせる', () => {
  it.each(['PENDING', 'IN_PROGRESS', 'SUSPENDED'] as const)('%s で未収下なら終わらせる', (status) => {
    expect(receptionToEndAfterForcedPrint({ status, collectedAt: undefined })).toBe(true);
  });
  it('収下済み・終わった受付・受付なしは触らない', () => {
    expect(receptionToEndAfterForcedPrint({ status: 'IN_PROGRESS', collectedAt: '2026-10-14T10:40:00' })).toBe(false);
    expect(receptionToEndAfterForcedPrint({ status: 'COMPLETED', collectedAt: undefined })).toBe(false);
    expect(receptionToEndAfterForcedPrint(null)).toBe(false);
  });
});

describe('forcedPrintAtMs —— 帯の時刻は備考と同じ後端の強制印刷時刻（T 実測 10-19 D: 備考 04:31・帯 04:32）', () => {
  it('🔴 後端が書いた JST の時刻を UTC の ms へ（秒・小数は切り捨て方向で同じ分になる）', () => {
    expect(forcedPrintAtMs(tab({ transactionProfileChoice: forcedChoice }))).toBe(Date.UTC(2026, 9, 14, 1, 42, 13));
    const noSec = { ...forcedChoice, forcedAt: '2026-10-19T04:31' } as SlipTabState['transactionProfileChoice'];
    expect(forcedPrintAtMs(tab({ transactionProfileChoice: noSec }))).toBe(Date.UTC(2026, 9, 18, 19, 31, 0));
  });
  it('強制印刷でない・時刻が読めない・タブが無いときは null（呼ぶ側が今の時刻を使う）', () => {
    expect(forcedPrintAtMs(tab())).toBeNull();
    expect(forcedPrintAtMs(tab({ transactionProfileChoice: { ...forcedChoice, generatedBy: 'OCR' } as SlipTabState['transactionProfileChoice'] }))).toBeNull();
    expect(forcedPrintAtMs(tab({ transactionProfileChoice: { ...forcedChoice, forcedAt: undefined } as SlipTabState['transactionProfileChoice'] }))).toBeNull();
    expect(forcedPrintAtMs(null)).toBeNull();
  });
});

/** 裁定 92 の続き（大王 11-06 卡答「藏红钮，说明先改内容」）: performSave が forced でも断る 3 類 */
describe('forcePrintDeadEnd —— 赤い釦を押しても刷れない 3 類は釦を出さない', () => {
  const adjustment = { productName: '', grossWeight: '0', emptyWeight: '0', dustRate: '0', weightDeduction: '0', unitPrice: '0', amount: '-3000' } as unknown as SlipFormItem;
  const named = { ...adjustment, productName: '運賃' } as SlipFormItem;
  const heavy = { ...item, netWeight: '99000.1' } as SlipFormItem;
  const split = { base: [{ ...item, netWeight: '100' }], plan: { parties: ['SAME', 'SAME'], moves: [[150]], unit: 'net' } } as unknown as SlipTabState['split'];

  it.each([
    ['重量の上限超え', { items: [heavy] }, 'overflow'],
    ['金額の上限超え（負の額も）', { totalAmount: -1000000000 }, 'overflow'],
    ['品名の無い金額だけの行', { items: [item, adjustment] }, 'unreasonable'],
    ['販売の金額だけの行', { slipType: 'SALE', items: [item, named] }, 'unreasonable'],
    ['拆単の移し過ぎ', { split }, 'split'],
  ] as const)('%s は %s（赤帯でも黙って止めても出さない）', (_name, over, kind) => {
    const t = tab(over as Partial<SlipTabState>);
    expect(forcePrintDeadEnd(t)).toBe(kind);
    expect(shouldOfferForcePrint({ ...t, hasError: true }, false)).toBe(false);
    expect(shouldOfferForcePrint(t, true)).toBe(false);
  });

  it('境界: 99,000kg ちょうど・999,999,999 円ちょうど・仕入の品名つき調整行は止めない（釦はいつもどおり）', () => {
    for (const over of [{ items: [{ ...item, netWeight: '99000' } as SlipFormItem] }, { totalAmount: 999999999 }, { items: [item, named] }]) {
      expect(forcePrintDeadEnd(tab(over))).toBeNull();
      expect(shouldOfferForcePrint(tab(over), true)).toBe(true);
    }
  });

  it('🔴 釦が出ていた間に行き止まりになったら枠を空けておく（裁定 111）。初めから行き止まりなら枠を作らない・直れば放す', () => {
    const dead = tab({ items: [heavy] });
    expect(forcePrintBarHeld(tab(), true, false)).toBe(true);   // 釦が出ている
    expect(forcePrintBarHeld(dead, true, true)).toBe(true);     // 出ていた → 同じ幅の枠のまま
    expect(forcePrintBarHeld(dead, false, true)).toBe(true);    // 保存を押して blocked が落ちても動かさない
    expect(forcePrintBarHeld({ ...dead, hasError: true }, false, false)).toBe(false); // 出ていなかった → 右下は 1px も動かない
    expect(forcePrintBarHeld(tab(), false, true)).toBe(false);  // 直って止める理由も無い → いつもの釦が消えるときと同じ
    expect(forcePrintBarHeld({ ...dead, slipStatus: 'VOID' } as SlipTabState, false, true)).toBe(false); // 作廃は枠も要らない
  });
});

import { describe, expect, it } from 'vitest';
import { counterRestartBody } from './counterRestartContext';
import type { SlipTabState } from '../types';

/**
 * 🔴 2026-10-11（OCR 平板の厳格化・審査 P2）: 「読み直し」の新しい受付も、新規受付と同じく今の明細を添える。
 * 添えないと server は本人資料の求め方（identityCheck）を決められず厳しい側へ倒れ、
 * 銅なし 1 万円未満（氏名＋署名だけ）の便が読み直しだけで電話・住所必須になっていた。
 */
const tab = (patch: Partial<SlipTabState>) => ({
  id: 'tab-1', plateNo: '1234', customerId: null, customerName: '', savedSlipId: null, slipType: 'PURCHASE',
  items: [{ productId: 7, productName: '合成鉄', amount: '9999' }], ...patch,
}) as unknown as SlipTabState;

describe('counterRestartBody', () => {
  it('買取は今の明細（商品・金額）を添える', () => {
    expect(counterRestartBody(tab({}), 'device-1').verificationItems).toEqual([{ productId: 7, amount: 9999 }]);
  });
  it('販売は添えない（server も販売には判定を書かない）', () => {
    expect(counterRestartBody(tab({ slipType: 'SALE' } as Partial<SlipTabState>), 'device-1').verificationItems).toBeUndefined();
  });
  // 🔴 裁定 223: 読み直しで印が落ちると、新しい受付の認人で档案の主車が書き換わる
  it('🔴 履歴の車を押した伝票は、新しい受付にも印を積む', () => {
    const picked = tab({ customerId: 77, plateNo: '45', pendingPlateRegion: '湘南', pendingPlateClass: '131', pendingPlateKana: 'さ',
      chosenHistoryCar: { customerId: 77, plateNo: '45', region: '湘南', plateClass: '131', kana: 'さ' } } as Partial<SlipTabState>);
    expect(JSON.parse(counterRestartBody(picked, 'device-1').displayJson!).historyCar)
      .toEqual({ customerId: 77, plateNo: '45', plateRegion: '湘南', plateClass: '131', plateKana: 'さ' });
  });
  it('履歴の車を押していなければ印は積まない', () => {
    expect(JSON.parse(counterRestartBody(tab({}), 'device-1').displayJson!).historyCar).toBeUndefined();
  });
  // 🔴 大王 2026-11-08 問答卡「能切，只管这一次」: 読み直しで「今回だけ黙る」が落ちると、新しい受付で急に喋り出す
  it('🔴 今回だけ黙らせた伝票は、読み直しの新しい受付にも合図を積む', () => {
    const muted = tab({ voiceOnce: { muted: true, customerId: null } } as Partial<SlipTabState>);
    expect(JSON.parse(counterRestartBody(muted, 'device-1').displayJson!).voiceOnceMuted).toBe(true);
  });
  it('客が変わった後の「今回だけ」は無効（合図を積まない）', () => {
    const stale = tab({ customerId: 88, voiceOnce: { muted: true, customerId: null } } as Partial<SlipTabState>);
    expect(JSON.parse(counterRestartBody(stale, 'device-1').displayJson!).voiceOnceMuted).toBeUndefined();
  });
});

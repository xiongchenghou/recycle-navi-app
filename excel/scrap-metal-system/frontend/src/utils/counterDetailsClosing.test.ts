import { describe, expect, it } from 'vitest';
import { counterDetailsClosingLine } from './counterDetailsClosing';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

import { counterDrinkPay, counterThanksCue } from './counterDrinkPerk';

/** 頁と同じく counterDrinkPay を通して渡す（p17 のお礼の声と同じ出どころ） */
const json = (o: object) => JSON.stringify({ items: [], ...o });
const key = (paymentMethod: string | null | undefined, slipType: string | null | undefined = 'PURCHASE', extra: object = {}) =>
  counterDetailsClosingLine({ autoCloseSeconds: null, pay: counterDrinkPay(json(paymentMethod === undefined ? extra : { paymentMethod, ...extra })), slipType }).key;

describe('明細確認後の緑の帯 3 段目（大王 11-10 Q3）', () => {
  it('🔴 買取の現金だけ「お支払いと伝票は…」', () => {
    expect(key('CASH')).toBe('counterTablet.details.awaitingCash');
    expect(key('CASH', undefined)).toBe('counterTablet.details.awaitingCash');
  });
  it('🔴 月結・振込・後払い・販売・わからないは「伝票は…」', () => {
    for (const pm of ['MONTHLY', 'TRANSFER', 'PAY_LATER', null, undefined, 'XYZ'])
      expect(key(pm), String(pm)).toBe('counterTablet.details.awaitingSlip');
    expect(key('CASH', 'SALE')).toBe('counterTablet.details.awaitingSlip');
  });
  it('🔴 支払方法の鍵が無く印紙の行が在れば現金の句（p17 のお礼の声と同じ判断・配音窓 11-11）', () => {
    expect(key(undefined, 'PURCHASE', { stampDuty: '¥200' })).toBe('counterTablet.details.awaitingCash');
    expect(key(undefined, 'PURCHASE')).toBe('counterTablet.details.awaitingSlip');
    // 頁が渡さなかった（pay 無し）は伝票の句（お金を約束しない）
    expect(counterDetailsClosingLine({ autoCloseSeconds: null, pay: undefined }).key).toBe('counterTablet.details.awaitingSlip');
  });
  it('🔴 帯の句と p17 のお礼の声は同じ方へ分かれる（買取の全組み合わせ）', () => {
    for (const pm of ['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER', 'XYZ', null, undefined]) for (const stamp of [{}, { stampDuty: '¥200' }]) {
      const d = json(pm === undefined ? stamp : { paymentMethod: pm, ...stamp });
      const band = key(pm, 'PURCHASE', stamp) === 'counterTablet.details.awaitingCash';
      expect(band, `${String(pm)} ${JSON.stringify(stamp)}`).toBe(counterThanksCue(d, false) === 'p17_thanks_cash');
    }
  });
  it('🔴 秒読みが在れば支払方法に関わらず「あと n 秒」（11-10 の自動で閉じるは変えない）', () => {
    expect(counterDetailsClosingLine({ autoCloseSeconds: 12, pay: 'CASH' })).toEqual({ key: 'counterTablet.details.closesIn', params: { n: 12 } });
    expect(counterDetailsClosingLine({ autoCloseSeconds: 0, pay: 'SLIP' }).key).toBe('counterTablet.details.closesIn');
  });
  it('🔴 日本語は大王の卡答の字のまま（三語とも在る）', () => {
    expect(jaJP['counterTablet.details.awaitingCash']).toBe('お支払いと伝票は係員がお持ちします。このままお待ちください');
    expect(jaJP['counterTablet.details.awaitingSlip']).toBe('伝票は係員がお持ちします。このままお待ちください');
    for (const loc of [zhCN, enUS]) {
      expect(loc['counterTablet.details.awaitingCash']?.length).toBeGreaterThan(5);
      expect(loc['counterTablet.details.awaitingSlip']?.length).toBeGreaterThan(5);
    }
  });
});

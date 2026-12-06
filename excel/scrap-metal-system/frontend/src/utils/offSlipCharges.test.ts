import { describe, expect, it } from 'vitest';
import {
  changedFromDefault, lineFromType, normalizeOffSlipQuantity, offSlipAllowed, offSlipAmount, offSlipChargesForRequest,
  offSlipCollectInCash, offSlipTotal, offSlipViewFloor, OFF_SLIP_VIEW_DAYS, gomiPaperCutLine, isGomiProductName, isWeighedOffSlip, weighedOffSlipQuantity,
} from './offSlipCharges';
import type { OffSlipChargeLine } from '../types';

const garbage = (quantity: number, unitPrice = 50): OffSlipChargeLine => ({
  chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity, unitPrice, defaultPrice: 50,
});

/** 別収費用（裁定 138〔仮番〕・D 草稿 SRLjKLm638AWxJNFJjtcA9） */
describe('別収費用の金額', () => {
  it('floor(数量 × 単価)・数量は 0.1 まで（後端 OffSlipChargeService.amountOf と同じ）', () => {
    expect(offSlipAmount(12.5, 40)).toBe(500);
    expect(offSlipAmount(3.3, 33)).toBe(108);      // 108.9 → 108
    expect(offSlipAmount(1.99, 100)).toBe(190);    // 1.9 × 100
    expect(offSlipAmount(0.1, 7)).toBe(0);
    expect(offSlipAmount(2.3, 100)).toBe(230);     // 浮動小数で 229 にならない
    expect(offSlipAmount(0, 50)).toBe(0);
  });
  it('合計は行ごとの截断の和', () => {
    expect(offSlipTotal([garbage(3.3, 33), garbage(3.3, 33)])).toBe(216);
    expect(offSlipTotal(undefined)).toBe(0);
  });
  it('件は整数・kg は 0.1 へ切り捨て', () => {
    expect(normalizeOffSlipQuantity(2.7, 'PIECE')).toBe(2);
    expect(normalizeOffSlipQuantity(2.79, 'KG')).toBe(2.7);
    expect(normalizeOffSlipQuantity(-1, 'KG')).toBe(0);
  });
});

describe('送る形', () => {
  it('読んでいないタブ（undefined）は送らない＝消さない。空は全部外す', () => {
    expect(offSlipChargesForRequest(undefined, 'PURCHASE')).toBeUndefined();
    expect(offSlipChargesForRequest([], 'PURCHASE')).toEqual([]);
  });
  it('数量 0 の行は落とし、販売には送らない（問 3）', () => {
    expect(offSlipChargesForRequest([garbage(0), garbage(12.5)], 'PURCHASE')).toEqual([{ ...garbage(12.5), amount: 625 }]);
    // 販売は空の一覧＝付いていた費用を外す（送らないと後端が古い費用を残す・Codex 審査 #1149）
    expect(offSlipChargesForRequest([garbage(12.5)], 'SALE')).toEqual([]);
    expect(offSlipChargesForRequest(undefined, 'SALE')).toEqual([]);
    expect(offSlipAllowed('SALE')).toBe(false);
    expect(offSlipAllowed('PURCHASE')).toBe(true);
  });
  it('量った行（V187）は数量を総重量 − 皮重で決め直し、差が 0 以下なら落とす', () => {
    const w = (gross: number, tare: number, sentQty = 999) => ({ ...garbage(sentQty, 150), grossWeight: gross, tareWeight: tare });
    expect(offSlipChargesForRequest([w(1300.04, 1180)], 'PURCHASE'))
      .toEqual([{ ...w(1300, 1180), quantity: 120, amount: 18_000 }]);
    expect(offSlipChargesForRequest([w(100, 100), w(100, 120)], 'PURCHASE')).toEqual([]);
    expect(weighedOffSlipQuantity(1250.55, 1180.09)).toBe(70.5);
    expect(isWeighedOffSlip(garbage(1))).toBe(false);
    expect(isWeighedOffSlip({ grossWeight: 1, tareWeight: 0 })).toBe(true);
  });
  it('量った行は総重量・皮重の両方があるときだけ／数量は各々 0.1 へ切り捨ててから引き、負は 0（A 審査 #1214）', () => {
    expect(isWeighedOffSlip({ grossWeight: 1, tareWeight: null })).toBe(false);
    expect(isWeighedOffSlip({ grossWeight: 1, tareWeight: undefined })).toBe(false);
    expect(isWeighedOffSlip({ grossWeight: null, tareWeight: 1 })).toBe(false);
    expect(weighedOffSlipQuantity(100.09, 10.01)).toBe(90);   // 引いてから丸めると 90.1
    expect(weighedOffSlipQuantity(10, 20)).toBe(0);
    expect(weighedOffSlipQuantity(10, 10)).toBe(0);
  });
  it('種類から作った行は既定単価・単価を変えたら「既定から変更」', () => {
    const line = lineFromType({ id: 3, name: 'タイヤ', unitKind: 'PIECE', unitLabel: '本', defaultPrice: 300, showOnEntry: true, sortOrder: 1 });
    expect(line).toMatchObject({ chargeTypeId: 3, unitPrice: 300, defaultPrice: 300, quantity: 0 });
    expect(changedFromDefault(line)).toBe(false);
    expect(changedFromDefault({ ...line, unitPrice: 250 })).toBe(true);
  });
  it('現金以外はゴミ代を現金で受け取る', () => {
    expect(offSlipCollectInCash('CASH')).toBe(false);
    expect(offSlipCollectInCash(undefined)).toBe(false);
    expect(offSlipCollectInCash('MONTHLY')).toBe(true);
  });
});

/** 裁定 151〔仮番〕・D 草稿 v3 */
describe('ゴミ行', () => {
  it('品目マスタの「ゴミ」は名前で見分ける（全角半角・空白・ひらがなも）、似た名前は貨物のまま', () => {
    for (const n of ['ゴミ', 'ごみ', ' ゴミ ', 'ｺﾞﾐ']) expect(isGomiProductName(n), n).toBe(true);
    for (const n of ['ゴミ袋', '銅', '', null, undefined]) expect(isGomiProductName(n), String(n)).toBe(false);
  });
  it('点線は貨物がちょうど 7 行のときだけ（6 行以下は紙に余白・8 行以上は続き伝票の区切りが出る）', () => {
    expect(gomiPaperCutLine(7, 7)).toBe(true);
    expect(gomiPaperCutLine(6, 7)).toBe(false);
    expect(gomiPaperCutLine(8, 7)).toBe(false);
  });
});

describe('画面は直近 7 日だけ（大王 2026-11-19）', () => {
  it('本日を含めて 7 日・月や年を跨いでも数える', () => {
    expect(OFF_SLIP_VIEW_DAYS).toBe(7);
    expect(offSlipViewFloor('2026-11-19')).toBe('2026-11-13');
    expect(offSlipViewFloor('2026-03-03')).toBe('2026-02-25');
    expect(offSlipViewFloor('2028-03-03')).toBe('2028-02-26');
    expect(offSlipViewFloor('2027-01-02')).toBe('2026-12-27');
  });
});

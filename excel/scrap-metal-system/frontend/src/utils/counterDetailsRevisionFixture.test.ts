import { describe, expect, it } from 'vitest';
import fixtureRaw from '../../../backend/src/test/resources/fixtures/counter-details-revisions.json?raw';
import { counterDetailsRevision } from './counterTablet';

/**
 * 後端の統合試験（CounterDetailConfirmationLongRevIntegrationTest）が使う「実際の rev」の固定ファイルを、
 * いまの counterDetailsRevision が<b>いま作る物と同じ</b>に保つ。
 *
 * <p>🔴 2026-10-07 本番 P0: rev は明細の中身ぜんぶの JSON（何百字）なのに、後端の列は VARCHAR(64)。
 * 試験が "r1" のような短い rev だけを使っていたので、実物の長さで初めて 500 になった。
 * 前端が rev の形を変えたらこの試験が赤くなる → 固定ファイルを作り直し、後端の試験も実物で回す。</p>
 */
const rows = [
  { productName: '雑品・混合金属（ダスト多め）', unit: 'kg', grossWeight: '2200.5', emptyWeight: '1200', dustDeduction: '50', weightDeduction: '10.5', netWeight: '940', unitPrice: '249.5', amount: '234529' },
  { productName: '銅くず（1 号・ピカ線）', unit: 'kg', grossWeight: '1250.0', emptyWeight: '300', dustDeduction: '12.5', weightDeduction: '0', netWeight: '937.5', unitPrice: '1180', amount: '1106250' },
  { productName: 'アルミサッシ（ガラス付き）', unit: 'kg', grossWeight: '182.5', emptyWeight: '0', dustDeduction: '0', weightDeduction: '2', netWeight: '180.5', unitPrice: '260', amount: '46930' },
  { productName: '真鍮（バルブ・水栓）', unit: 'kg', grossWeight: '48.2', emptyWeight: '0', dustDeduction: '0', weightDeduction: '0', netWeight: '48.2', unitPrice: '640', amount: '30848' },
  { productName: '鉄くず（ガス切断材）', unit: 'kg', grossWeight: '5120', emptyWeight: '2100', dustDeduction: '151', weightDeduction: '0', netWeight: '2869', unitPrice: '49', amount: '140581' },
];
const remarks = '顧客申出により現地引取。ガラ混じりのため重量引き 2kg 反映済み。次回から単価見直し（担当：四本松）。';

describe('後端の試験が使う実際の rev', () => {
  const fixture = JSON.parse(fixtureRaw) as { purchase: string; sale: string };
  it('買取・販売とも、いまの counterDetailsRevision の出力と一字も違わない', () => {
    expect(fixture.purchase).toBe(counterDetailsRevision(rows, 1559138, remarks,
      { stampDuty: '¥200', actualPayment: '¥1,558,938' }, undefined, [{ seq: 1, itemCount: 5, total: '¥1,559,138' }]));
    expect(fixture.sale).toBe(counterDetailsRevision(rows, 1715052, remarks, undefined,
      { mode: 'SALE', subtotal: '¥1,559,138', tax: '¥155,914', taxRate: 10 },
      [{ seq: 1, itemCount: 3, total: '¥1,387,709' }, { seq: 2, itemCount: 2, total: '¥327,343' }]));
  });
  it('🔴 実物の rev は 64 文字を大きく超える（短い rev だけの試験では本番の長さを踏めない）', () => {
    expect(fixture.purchase.length).toBeGreaterThan(500);
    expect(fixture.sale.length).toBeGreaterThan(500);
  });
});

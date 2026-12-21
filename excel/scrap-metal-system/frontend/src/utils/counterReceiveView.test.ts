import { describe, expect, it } from 'vitest';
import { counterReceipt } from './counterReceipt';
import { counterReceiveAmountPx, counterReceiveSeats, counterReceiveView, type CounterReceiveInput } from './counterReceiveView';

const cash = counterReceipt({ total: '¥38,290', slipType: 'PURCHASE', paymentMethod: 'CASH' });
const base: CounterReceiveInput = {
  confirmed: true, slipType: 'PURCHASE', total: '¥38,290', receipt: cash, pay: 'CASH', autoCloseSeconds: null, bandTaken: false,
  drink: false, drinkBigBox: false, priceCard: false, review: false, firstVisit: null,
};
const view = (over: Partial<CounterReceiveInput>) => counterReceiveView({ ...base, ...over });
const states = (over: Partial<CounterReceiveInput>) => view(over)!.steps.map(s => s.state);
const words = (over: Partial<CounterReceiveInput>) => view(over)!.message.map(m => m.key);

describe('counterReceiveView（「確定する」の後の「お受け取り」・大王 2026-12-21）', () => {
  it('出さない便: 確定前・販売・合計なし・古い特典の帯／機台へ戻る便', () => {
    expect(view({})).not.toBeNull();
    expect(view({ confirmed: false })).toBeNull();
    expect(view({ slipType: 'SALE' })).toBeNull();
    expect(view({ total: undefined })).toBeNull();
    expect(view({ bandTaken: true })).toBeNull();
  });

  it('現金: 大きい字は<実際に渡す額>（印紙・ゴミを引いた後）', () => {
    const receipt = counterReceipt({ total: '¥52,000', slipType: 'PURCHASE', paymentMethod: 'CASH', stampLine: { stampDuty: '¥200', actualPayment: '¥51,800' } });
    const v = view({ total: '¥52,000', receipt })!;
    expect(v.amount).toBe('¥51,800');
    expect(v.labelKey).toBe('counterTablet.receive.labelCash');
    expect(view({})!.amount).toBe('¥38,290');
  });

  it('月結・振込・支払方法が分からない便は現金の言葉を一つも出さない', () => {
    for (const paymentMethod of ['MONTHLY', 'TRANSFER', 'PAY_LATER', undefined]) {
      const receipt = counterReceipt({ total: '¥38,290', slipType: 'PURCHASE', paymentMethod });
      for (const autoCloseSeconds of [null, 20]) {
        const v = view({ receipt, pay: 'SLIP', autoCloseSeconds })!;
        expect(v.labelKey, String(paymentMethod)).toBe('counterTablet.receive.labelOther');
        expect(v.amount).toBe('¥38,290');
        expect(v.steps[2].labelKey).toBe('counterTablet.receive.stepHandSlip');
        expect(v.message.map(m => m.key)).not.toContain('counterTablet.receive.bringCash');
      }
    }
  });

  it('受付票が現金の形でも、支払方法を現金と言い切れない便は現金の言葉を出さない', () => {
    expect(cash.pay?.key).toBe('cash');
    const v = view({ pay: 'SLIP', autoCloseSeconds: 20 })!;
    expect(v.labelKey).toBe('counterTablet.receive.labelOther');
    expect(v.steps[2].labelKey).toBe('counterTablet.receive.stepHandSlip');
    expect(v.message[0].key).toBe('counterTablet.receive.bringSlip');
  });

  it('頂く便（ゴミ代が買取額を超えた）は「お受け取り額」と言わない', () => {
    const receipt = counterReceipt({ total: '¥1,000', slipType: 'PURCHASE', paymentMethod: 'CASH',
      offSlip: { offSlipTotal: '¥3,000', offSlipCollectNet: '¥2,000' } });
    expect(receipt.pay?.key).toBe('collect');
    const v = view({ total: '¥1,000', receipt })!;
    expect(v.collect).toBe(true);
    expect(v.labelKey).toBe('counterTablet.details.receipt.collect');
    expect(v.steps[2].labelKey).toBe('counterTablet.receive.stepHandSlip');
  });

  it('段は PC が印刷を出した事実だけで進む。出す前は「印刷しています」と言わない', () => {
    expect(states({ autoCloseSeconds: null })).toEqual(['done', 'now', 'todo']);
    expect(words({ autoCloseSeconds: null })).toEqual(['counterTablet.receive.preparing', 'counterTablet.receive.waitHere']);
    expect(states({ autoCloseSeconds: 24 })).toEqual(['done', 'done', 'now']);
    expect(view({ autoCloseSeconds: 24 })!.message).toEqual([
      { key: 'counterTablet.receive.bringCash' }, { key: 'counterTablet.details.closesIn', params: { n: 24 } },
    ]);
  });

  it('右の席は一度に 1 つ: 飲み物の大枠 → 価格のお知らせ → 飲み物 → 口コミ → 無し', () => {
    expect(view({ drink: true, drinkBigBox: true, priceCard: true })!.side).toBe('drink');
    expect(view({ drink: true, priceCard: true })!.side).toBe('price');
    expect(view({ priceCard: true, review: true })!.side).toBe('price');
    expect(view({ drink: true, review: true })!.side).toBe('drink');
    expect(view({ review: true })!.side).toBe('review');
    expect(view({})!.side).toBeNull();
  });

  it('下の行: 初めての客だけ「次回からは」。価格の札が席を取った便は飲み物の一行を残す', () => {
    expect(view({ firstVisit: true })!.foot).toBe('nextFaster');
    expect(view({ firstVisit: false })!.foot).toBeNull();
    expect(view({ firstVisit: null })!.foot).toBeNull();
    expect(view({ drink: true, priceCard: true, firstVisit: false })!.foot).toBe('drink');
    expect(view({ drink: true, firstVisit: false })!.foot).toBeNull();
  });

  it('金額の字は席に入る一番大きい字（8 桁でも折れない・88 を超えない）', () => {
    expect(counterReceiveAmountPx('¥38,290', 540)).toBe(88);
    const px = counterReceiveAmountPx('¥12,503,745', 420);
    expect(px).toBeLessThan(88);
    expect(px * (9 * 0.64 + 2 * 0.32)).toBeLessThanOrEqual(420);
    expect(counterReceiveAmountPx('¥12,503,745', 100)).toBe(40);
  });

  it('縦長の画面は上下に積む。右の席が無ければ全幅', () => {
    expect(counterReceiveSeats(700, true, true)).toMatchObject({ stacked: true, leftW: 652 });
    expect(counterReceiveSeats(984, false, false).leftW).toBe(936);
    const wide = counterReceiveSeats(984, false, true);
    expect(wide.stacked).toBe(false);
    expect(wide.leftW).toBeLessThan(560);
  });
});

import { describe, expect, it } from 'vitest';
import { counterDrinkNotice, counterDrinkPay, counterDrinkPerk, counterThanksCue, DONE_FACE_MS } from './counterDrinkPerk';
import { CUES } from './counterPageVoice';
import { jaJP } from '../i18n/locales/ja-JP';
import { enUS } from '../i18n/locales/en-US';

/** PC の counterDetailsSnapshot が送る形（買取） */
const purchase = (total: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  items: [{ name: '銅', amount: total }], total, summary: { slipType: 'PURCHASE', taxRate: '10' }, ...extra,
});

describe('counterDrinkPerk — 飲み物のご案内（大王 2026-10-23: 買取・束の合計 5,000 円以上）', () => {
  it('買取で合計 ¥5,000 ちょうどは出す・¥4,999 は出さない', () => {
    expect(counterDrinkPerk(purchase('¥5,000'))).toBe(true);
    expect(counterDrinkPerk(purchase('¥4,999'))).toBe(false);
    expect(counterDrinkPerk(purchase('¥123,456'))).toBe(true);
  });

  it('続き伝票は束の合計で判定する（1 枚ずつでは 5,000 未満でも出す）', () => {
    expect(counterDrinkPerk(purchase('¥6,000', {
      slips: [{ seq: 1, itemCount: 1, total: '¥3,000' }, { seq: 2, itemCount: 1, total: '¥3,000' }],
    }))).toBe(true);
  });

  it('🔴 販売は金額に関わらず出さない', () => {
    expect(counterDrinkPerk(JSON.stringify({ mode: 'SALE', total: '¥50,000', summary: { slipType: 'SALE' } }))).toBe(false);
    expect(counterDrinkPerk(JSON.stringify({ total: '¥50,000', summary: { slipType: 'SALE' } }))).toBe(false);
    expect(counterDrinkPerk(JSON.stringify({ mode: 'SALE', total: '¥50,000', summary: { slipType: 'PURCHASE' } }))).toBe(false);
  });

  it('取引の種別・合計が読めない便は出さない（推測で出さない）', () => {
    expect(counterDrinkPerk(JSON.stringify({ total: '¥50,000' }))).toBe(false);
    expect(counterDrinkPerk(purchase('-'))).toBe(false);
    expect(counterDrinkPerk(JSON.stringify({ summary: { slipType: 'PURCHASE' } }))).toBe(false);
    expect(counterDrinkPerk(null)).toBe(false);
    expect(counterDrinkPerk('')).toBe(false);
    expect(counterDrinkPerk('{壊れた')).toBe(false);
  });

  it('法人の快速受付（mode・summary を持たない白名単の形）も買取として出す（A 査読 #1068 ①）', () => {
    // SlipForm.sendCorporateQuick が送る形（mode・summary なし）
    const quick = (total: string) => JSON.stringify({ company: { name: '株式会社テスト' }, partyKind: 'CORPORATE',
      items: [{ name: '鉄', amount: total }], total });
    expect(counterDrinkPerk(quick('¥80,000'), true)).toBe(true);
    expect(counterDrinkPerk(quick('¥5,000'), true)).toBe(true);
    expect(counterDrinkPerk(quick('¥4,999'), true)).toBe(false);
    // 快速の印が無ければ種別不明のまま出さない
    expect(counterDrinkPerk(quick('¥80,000'))).toBe(false);
    // 快速でも販売と書いてあれば出さない
    expect(counterDrinkPerk(JSON.stringify({ mode: 'SALE', total: '¥80,000' }), true)).toBe(false);
  });

  it('値引きで合計が負になった便は出さない', () => {
    expect(counterDrinkPerk(purchase('¥-8,000'))).toBe(false);
  });
});

describe('完了画面の長さ（10-25: 飲み物の便もふだんの 8 秒）', () => {
  it('8 秒', () => {
    expect(DONE_FACE_MS).toBe(8_000);
  });
});

describe('counterDrinkPay — 係員が持って来る物（大王 2026-10-25 方案 A）', () => {
  it('現金は「伝票と代金」', () => {
    expect(counterDrinkPay(purchase('¥8,000', { paymentMethod: 'CASH' }))).toBe('CASH');
  });

  it('振込・月結・後払いは「伝票」だけ（印紙代の行が来ていても PC の支払方法が勝つ）', () => {
    for (const m of ['TRANSFER', 'MONTHLY', 'PAY_LATER']) {
      expect(counterDrinkPay(purchase('¥80,000', { paymentMethod: m }))).toBe('SLIP');
      expect(counterDrinkPay(purchase('¥80,000', { paymentMethod: m, stampDuty: '¥200' }))).toBe('SLIP');
    }
  });

  it('支払方法が来ない便（法人の快速・旧い PC）: 印紙代の行があれば現金、無ければ「伝票」', () => {
    expect(counterDrinkPay(purchase('¥80,000', { stampDuty: '¥200', actualPayment: '¥79,800' }))).toBe('CASH');
    expect(counterDrinkPay(purchase('¥8,000'))).toBe('SLIP');
  });

  it('知らない値・壊れた JSON は「伝票」へ倒す（代金を約束しない）', () => {
    expect(counterDrinkPay(purchase('¥8,000', { paymentMethod: 'cash' }))).toBe('SLIP');
    expect(counterDrinkPay(purchase('¥8,000', { paymentMethod: 1 }))).toBe('SLIP');
    // この系統の振込は 'TRANSFER'。他の呼び名（BANK_TRANSFER）が来ても代金を約束しない
    expect(counterDrinkPay(purchase('¥8,000', { paymentMethod: 'BANK_TRANSFER', stampDuty: '¥200' }))).toBe('SLIP');
    expect(counterDrinkPay('{')).toBe('SLIP');
    expect(counterDrinkPay(null)).toBe('SLIP');
  });
});

describe('counterDrinkNotice — 確定直後の帯の文と声', () => {
  it('現金の買取 5,000 円以上 → p17_drink_cash・伝票と代金の文', () => {
    expect(counterDrinkNotice(purchase('¥5,000', { paymentMethod: 'CASH' })))
      .toEqual({ pay: 'CASH', cue: 'p17_drink_cash', textKey: 'counterTablet.details.drinkCash' });
  });

  it('振込の買取 → p17_drink_slip・伝票だけの文', () => {
    expect(counterDrinkNotice(purchase('¥12,000', { paymentMethod: 'TRANSFER' })))
      .toEqual({ pay: 'SLIP', cue: 'p17_drink_slip', textKey: 'counterTablet.details.drinkSlip' });
  });

  it('PC が送り直したら最後に届いた明細の支払方法で決め直す（受付の displayJson をそのまま読む）', () => {
    const first = purchase('¥12,000', { paymentMethod: 'CASH' });
    const resent = purchase('¥12,000', { paymentMethod: 'TRANSFER' });
    expect(counterDrinkNotice(first)?.cue).toBe('p17_drink_cash');
    expect(counterDrinkNotice(resent)?.cue).toBe('p17_drink_slip');
    expect(counterDrinkNotice(purchase('¥12,000', { paymentMethod: 'CASH' }))?.cue).toBe('p17_drink_cash');
  });

  it('支払方法が読めない便 → 伝票だけ', () => {
    expect(counterDrinkNotice(purchase('¥12,000'))?.cue).toBe('p17_drink_slip');
  });

  it('5,000 円未満・販売は null（明細頁はいつもどおり）', () => {
    expect(counterDrinkNotice(purchase('¥4,999', { paymentMethod: 'CASH' }))).toBeNull();
    expect(counterDrinkNotice(JSON.stringify({ mode: 'SALE', total: '¥50,000', summary: { slipType: 'SALE' }, paymentMethod: 'CASH' }))).toBeNull();
  });

  it('🔴 帯の文と声は同じ一句（大王 2026-10-25「画面の字と声を揃える」）', () => {
    for (const n of [counterDrinkNotice(purchase('¥9,000', { paymentMethod: 'CASH' })), counterDrinkNotice(purchase('¥9,000'))]) {
      expect(n).not.toBeNull();
      const key = n!.textKey as keyof typeof jaJP;
      expect(jaJP[key]).toBe(CUES[n!.cue].ja.phrase);
      expect(enUS[key]).toBe(CUES[n!.cue].en.phrase);
    }
  });

  it('法人の快速（mode・summary・支払方法なし）も出す・文は伝票だけ', () => {
    const quick = JSON.stringify({ items: [{ name: '銅' }], total: '¥9,000' });
    expect(counterDrinkNotice(quick)).toBeNull();
    expect(counterDrinkNotice(quick, true)?.cue).toBe('p17_drink_slip');
  });
});

describe('counterThanksCue — 確定直後のお礼（大王 2026-10-26）', () => {
  it('現金の買取は「伝票とお金」・現金以外と読めない便は「伝票」', () => {
    expect(counterThanksCue(purchase('¥3,000', { paymentMethod: 'CASH' }), false)).toBe('p17_thanks_cash');
    expect(counterThanksCue(purchase('¥3,000', { paymentMethod: 'TRANSFER' }), false)).toBe('p17_thanks_slip');
    expect(counterThanksCue(purchase('¥3,000'), false)).toBe('p17_thanks_slip');
    expect(counterThanksCue(null, false)).toBe('p17_thanks_slip');
  });
  it('🔴 販売は現金でも「伝票」だけ（受付の印・表示 JSON のどちらで分かっても）', () => {
    const sale = (extra: Record<string, unknown>) => JSON.stringify({ total: '¥3,000', paymentMethod: 'CASH', ...extra });
    expect(counterThanksCue(sale({}), true)).toBe('p17_thanks_slip');
    expect(counterThanksCue(sale({ mode: 'SALE' }), false)).toBe('p17_thanks_slip');
    expect(counterThanksCue(sale({ summary: { slipType: 'SALE' } }), false)).toBe('p17_thanks_slip');
  });
});

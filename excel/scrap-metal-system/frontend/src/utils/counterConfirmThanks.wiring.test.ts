import { describe, expect, it } from 'vitest';
import pageSrc from '../pages/CounterTabletPage.tsx?raw';
import { counterConfirmThanksInput } from './counterDrinkPerk';
import { counterPageCue, type CounterPageCueInput } from './counterPageCue';

// 「確定する」直後のお礼（大王 2026-10-26）の繋ぎ目。判断は counterConfirmThanksInput、頁はそれを広げるだけ
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const base: CounterPageCueInput = {
  face: 'serving', sale: false, saleSigning: false, quick: false, step: 'DETAILS', profilePage: 'scan',
  idFace: 'SCAN', scanPhase: 'IDLE', camera: 'READY', noIdSent: false, takeBackApplies: false,
};
const cash = JSON.stringify({ items: [{ name: '銅' }], total: '¥3,000', paymentMethod: 'CASH', summary: { slipType: 'PURCHASE' } });
const saleJson = JSON.stringify({ mode: 'SALE', total: '¥3,000', paymentMethod: 'CASH', summary: { slipType: 'SALE' } });

describe('counterConfirmThanksInput — 頁の声へ渡すお礼の分', () => {
  it('買取: PC 待ちになった時だけお礼（現金は「伝票とお金」）', () => {
    expect(counterConfirmThanksInput({ displayJson: cash, sale: false, saleConfirmed: false, awaitingPc: true }))
      .toEqual({ thanksCue: 'p17_thanks_cash', saleConfirmed: false });
    expect(counterConfirmThanksInput({ displayJson: cash, sale: false, saleConfirmed: true, awaitingPc: false }))
      .toEqual({ thanksCue: null, saleConfirmed: false });
  });
  it('販売: 署名まで確定した後だけ・現金でも「伝票」', () => {
    expect(counterConfirmThanksInput({ displayJson: saleJson, sale: true, saleConfirmed: true, awaitingPc: true }))
      .toEqual({ thanksCue: 'p17_thanks_slip', saleConfirmed: true });
    expect(counterConfirmThanksInput({ displayJson: saleJson, sale: true, saleConfirmed: false, awaitingPc: true }))
      .toEqual({ thanksCue: null, saleConfirmed: false });
  });
  it('買取: 5 万以上の特典が帯を持つ間（盆を取っている最中も）はお礼を言わず特典の声を待つ', () => {
    expect(counterConfirmThanksInput({ displayJson: cash, sale: false, saleConfirmed: false, awaitingPc: true, perkHoldsBand: true }))
      .toEqual({ thanksCue: null, saleConfirmed: false });
    expect(counterPageCue({ ...base, awaitingPc: true, perkCue: null,
      ...counterConfirmThanksInput({ displayJson: cash, sale: false, saleConfirmed: false, awaitingPc: true, perkHoldsBand: true }) }))
      .toBeNull();
    // 盆が空・取れない（帯を持たない）なら従来どおりお礼
    expect(counterConfirmThanksInput({ displayJson: cash, sale: false, saleConfirmed: false, awaitingPc: true, perkHoldsBand: false }))
      .toEqual({ thanksCue: 'p17_thanks_cash', saleConfirmed: false });
  });
  it('広げた入力で頁の声まで通る（買取 PC 待ち・販売確定後）', () => {
    expect(counterPageCue({ ...base, awaitingPc: true,
      ...counterConfirmThanksInput({ displayJson: cash, sale: false, saleConfirmed: false, awaitingPc: true }) }))
      .toBe('p17_thanks_cash');
    expect(counterPageCue({ ...base, sale: true, saleItemsReady: true, awaitingPc: true,
      ...counterConfirmThanksInput({ displayJson: saleJson, sale: true, saleConfirmed: true, awaitingPc: true }) }))
      .toBe('p17_thanks_slip');
  });
});

describe('CounterTabletPage の繋ぎ目', () => {
  const src = code(pageSrc);
  const start = src.indexOf('const pageCueInput: CounterPageCueInput = {');
  const block = src.slice(start, src.indexOf('};', start));
  it('母数', () => {
    expect(pageSrc.length).toBeGreaterThan(20_000);
    expect(start).toBeGreaterThan(0);
    expect(block).toContain('drinkCue:');
  });
  it('🔴 pageCueInput はお礼の分を counterConfirmThanksInput から広げる（実の値を渡す）', () => {
    expect(block).toMatch(/\.\.\.counterConfirmThanksInput\(\{/);
    expect(block).toMatch(/displayJson:\s*session\?\.displayJson/);
    expect(block).toMatch(/sale:\s*display\.mode === 'SALE'/);
    expect(block).toMatch(/saleConfirmed:\s*saleState\.confirmed/);
    expect(block).toMatch(/\bawaitingPc,\s*perkHoldsBand\b[\s,]*\}\)/);
  });
  it('🔴 お礼の判断を頁に書き写さない（thanksCue / saleConfirmed を直に書かない）', () => {
    expect(block).not.toMatch(/\bthanksCue\s*:/);
    expect(block).not.toMatch(/counterThanksCue\(/);
  });
  it('pageCueInput が頁の声へ渡っている', () => {
    // スロットの「明細ができたよ」も同じ判断を読むので、一度 pageCue に受ける（渡す先は同じ）
    expect(src).toMatch(/const pageCue = [^;]*counterPageCue\(pageCueInput\);/);
    expect(src).toMatch(/useCounterPageVoice\(pageCue,/);
  });
});

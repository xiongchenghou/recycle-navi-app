import { describe, expect, it } from 'vitest';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';
import {
  AMOUNT_PAD_X, CELL_PAD_X, DETAILS_HEAD_SUB_PX,
  counterDetailsBreakdown, counterDetailsHeadSub, counterDetailsHeadUnit, counterDetailsPageLayout, counterDetailsRowPad,
  counterDetailsTotalPx, counterHeadSubEm, counterSplitQuantity, counterTextEm, fitCounterDetailsTable,
  DETAILS_TABLE_END_H, DETAILS_TABLE_FEW_ROWS_MAX_H, DETAILS_TABLE_GROUP_H, DETAILS_TABLE_HEAD_H, DETAILS_TABLE_ROW_MIN_H,
} from './counterDetailsLayout';

const wide = counterDetailsPageLayout(984, 655);
const box = (rows: number, rowH: number, groups = 0) => 3 + DETAILS_TABLE_HEAD_H + groups * DETAILS_TABLE_GROUP_H + rows * rowH;

/** 裁定 232〔仮番〕・D 草稿 7VeqXzWyiqm5Jx327u3FWQ */
describe('counterDetailsPageLayout', () => {
  it('1024×744 の柱（984×655）: 合計区 112・右 440・主釦 72・細条に副句あり', () => {
    expect(wide).toMatchObject({ narrow: false, mid: false, small: false, headH: 48, padY: 12, receiptH: 112, receiptRightW: 440, primaryH: 72, stripSub: true, stripArt: true });
  });
  it('917×666 の柱（877×577）: 高さが足りない段・右 440・細条の副句は外す', () => {
    expect(counterDetailsPageLayout(877, 577)).toMatchObject({ mid: false, small: true, headH: 44, padY: 8, receiptH: 104, receiptRightW: 440, primaryH: 72, stripSub: false });
  });
  it('幅 860 未満は右 360・低すぎる便だけ主釦 60（下限 56 は割らない）', () => {
    const l = counterDetailsPageLayout(722, 514 - 4);
    expect(l).toMatchObject({ mid: true, receiptRightW: 360, primaryH: 60 });
    expect(l.primaryH).toBeGreaterThanOrEqual(56);
  });
  it('幅 676 未満は合計区を縦に積む', () => {
    expect(counterDetailsPageLayout(531, 655)).toMatchObject({ narrow: true, receiptRightW: null, receiptH: 210, stripArt: false });
  });
  it('まだ測れていない（null・0）便は 1024×744 の柱として組む', () => {
    expect(counterDetailsPageLayout(null, null)).toEqual(wide);
    expect(counterDetailsPageLayout(0, 0)).toEqual(wide);
  });
});

describe('fitCounterDetailsTable', () => {
  it('🔴 箱を行数で割って撑满する（余りを下に残さない）', () => {
    for (const rows of [1, 2, 3, 5, 7]) {
      const h = box(rows, 80) + rows - 1;
      const fit = fitCounterDetailsTable(h, rows, 0, wide, 'ja-JP');
      expect(fit.rowH).toBe(Math.floor((h - 3 - DETAILS_TABLE_HEAD_H) / rows));
      expect(h - 3 - DETAILS_TABLE_HEAD_H - fit.rowH * rows).toBeLessThan(rows);
    }
  });
  it('伝票の組頭の高さは先に引く', () => {
    expect(fitCounterDetailsTable(box(3, 60, 2), 3, 2, wide, 'ja-JP').rowH).toBe(60);
  });
  it('🔴 行が多すぎる便は下限で止める（押し潰さず箱の中を滾らせる）', () => {
    expect(fitCounterDetailsTable(200, 14, 0, wide, 'ja-JP')).toMatchObject({ rowH: DETAILS_TABLE_ROW_MIN_H, tier: 's' });
  });
  it('測れていない便も下限で組む', () => {
    expect(fitCounterDetailsTable(undefined, 3, 0, wide, 'ja-JP').rowH).toBe(DETAILS_TABLE_ROW_MIN_H);
    expect(fitCounterDetailsTable(0, 3, 0, wide, 'ja-JP').rowH).toBe(DETAILS_TABLE_ROW_MIN_H);
  });
  it.each([[130, 'card'], [129, 'l'], [52, 'l'], [51, 'm'], [42, 'm'], [41, 's']] as const)('行高 %i は %s', (rowH, tier) => {
    expect(fitCounterDetailsTable(box(1, rowH), 1, 0, wide, 'ja-JP').tier).toBe(tier);
  });
  it('🔴 金額は 1 行の便でも合計の 42px を超えない（裁定 152）', () => {
    const fit = fitCounterDetailsTable(500, 1, 0, wide, 'ja-JP', [{ amount: '¥1,000' }]);
    expect(fit.tier).toBe('card');
    expect(fit.px.amount).toBeLessThan(42);
  });
  it('🔴 長い数字は列に収まる字まで抑える（切れない）・13px 未満にはしない', () => {
    const amount = '¥12,345,678';
    const fit = fitCounterDetailsTable(box(1, 60), 1, 0, wide, 'ja-JP', [{ amount }]);
    expect(counterTextEm(amount) * 1.2 * fit.px.amount).toBeLessThanOrEqual(fit.widths.amount - 16);
    expect(fitCounterDetailsTable(box(1, 60), 1, 0, wide, 'ja-JP', [{ amount: '¥' + '9'.repeat(60) }]).px.amount).toBe(13);
  });
  it('🔴 狭い幅でも単位込みの正味が列に入る', () => {
    const narrow = counterDetailsPageLayout(531, 655);
    const fit = fitCounterDetailsTable(box(7, 40), 7, 0, narrow, 'ja-JP', [{ netWeight: '12,345.5kg' }]);
    expect((counterTextEm('12,345.5') + counterTextEm('kg') * 0.62) * fit.px.net).toBeLessThanOrEqual(fit.widths.net - 10);
  });
  it('🔴 実測の桁: ¥1,505,090 は 7 行の便でも金額の列に入る（1024 幅で太枠に触れた）', () => {
    const fit = fitCounterDetailsTable(box(7, 48), 7, 0, wide, 'ja-JP', [{ amount: '¥1,505,090' }]);
    expect(127 / 20 * fit.px.amount).toBeLessThanOrEqual(fit.widths.amount - 16);
  });
  it('英語の 1 行カードは品名を抑える', () => {
    expect(fitCounterDetailsTable(500, 1, 0, wide, 'en-US').px.name).toBeLessThanOrEqual(24);
  });
  it('No. の丸は列幅に収まる', () => {
    for (const l of [wide, counterDetailsPageLayout(800, 655), counterDetailsPageLayout(531, 655)]) {
      for (const rows of [1, 3, 7]) {
        const fit = fitCounterDetailsTable(450, rows, 0, l, 'ja-JP');
        expect(fit.px.no).toBeLessThanOrEqual(fit.widths.no - 8);
      }
    }
  });
});

describe('counterSplitQuantity', () => {
  it('単位を分ける', () => {
    expect(counterSplitQuantity('3,290.0kg')).toEqual({ number: '3,290.0', unit: 'kg' });
    expect(counterSplitQuantity('12本')).toEqual({ number: '12', unit: '本' });
    expect(counterSplitQuantity('3 本')).toEqual({ number: '3', unit: '本' });
  });
  it('単位の無い値・空はそのまま', () => {
    expect(counterSplitQuantity('100')).toEqual({ number: '100', unit: '' });
    expect(counterSplitQuantity('-')).toEqual({ number: '-', unit: '' });
    expect(counterSplitQuantity('')).toEqual({ number: '', unit: '' });
  });
});

describe('counterDetailsBreakdown', () => {
  it('🔴 値のある項目を紙の順で全部返す（裁定 90）', () => {
    expect(counterDetailsBreakdown({ grossWeight: '3,290.0kg', emptyWeight: '3,000.0kg', dustDeduction: '14.5kg', weightDeduction: '1.0kg' })).toEqual({
      parts: [
        { key: 'grossWeight', number: '3,290.0' }, { key: 'emptyWeight', number: '3,000.0' },
        { key: 'dustDeduction', number: '14.5' }, { key: 'weightDeduction', number: '1.0' },
      ],
      unit: 'kg',
    });
  });
  it('🔴 空の項目は出さず、架空の 0 も作らない', () => {
    expect(counterDetailsBreakdown({ grossWeight: '100.0kg' }).parts).toEqual([{ key: 'grossWeight', number: '100.0' }]);
    expect(counterDetailsBreakdown({})).toEqual({ parts: [], unit: '' });
  });
});

describe('counterTextEm', () => {
  it('🔴 合計は右列を超えない: 英語の見出し＋8 桁は幅 360 で字を落とす・渡す額の 28px は割らない', () => {
    const en = 'Total (incl. tax)';
    const px = counterDetailsTotalPx('¥12,503,745', en, 360);
    expect(px).toBeLessThan(42);
    expect(px).toBeGreaterThanOrEqual(28);
    expect(counterDetailsTotalPx('¥12,503,745', en, 440)).toBeGreaterThan(px);
    expect(counterDetailsTotalPx('¥79,000', '合計（税込）', 440)).toBe(42);
    expect(counterDetailsTotalPx('¥12,503,745', en, null)).toBe(42);
    expect(counterDetailsTotalPx(undefined, en, 360)).toBe(42);
  });
  it('数字 0.6・区切り 0.3・漢字 1', () => {
    expect(counterTextEm('¥1,180')).toBeCloseTo(0.6 * 5 + 0.3);
    expect(counterTextEm('本')).toBe(1);
  });
});

/** 明細の見た目改善 A〜H（大王 11-24「全开 A〜H」・D 草稿 1MnGyzUW7xj2icqbPhsj6U） */
describe('明細の見た目改善', () => {
  /* 1024×744 の実箱 373px（裁定 232） */
  const BOX = 373;
  it('🔴 H: 1〜2 行は行高を 132 で止め、カードの段のまま・下に終わりの線', () => {
    for (const rows of [1, 2]) {
      const fit = fitCounterDetailsTable(BOX, rows, 0, wide, 'ja-JP');
      expect(fit.rowH).toBe(DETAILS_TABLE_FEW_ROWS_MAX_H);
      expect(fit.tier).toBe('card');
      expect(fit.endLine).toBe(true);
    }
  });
  it('🔴 H: 3 行からは従来どおり箱を撑满・終わりの線なし', () => {
    const fit = fitCounterDetailsTable(BOX, 3, 0, wide, 'ja-JP');
    expect(fit.rowH).toBe(Math.floor((BOX - 3 - DETAILS_TABLE_HEAD_H) / 3));
    expect(fit.endLine).toBe(false);
  });
  it('H: 箱が低く 132 に届かない 1〜2 行は撑满のまま・線を置く余地が無ければ出さない', () => {
    const low = fitCounterDetailsTable(box(2, 100), 2, 0, wide, 'ja-JP');
    expect(low).toMatchObject({ rowH: 100, endLine: false });
    const tight = fitCounterDetailsTable(box(1, DETAILS_TABLE_FEW_ROWS_MAX_H) + DETAILS_TABLE_END_H - 1, 1, 0, wide, 'ja-JP');
    expect(tight).toMatchObject({ rowH: DETAILS_TABLE_FEW_ROWS_MAX_H, endLine: false });
  });
  it('🔴 B: 単価は金額・正味より小さい（カード〜s の 4 段とも）', () => {
    const tiers = new Set<string>();
    for (const [h, rows] of [[BOX, 1], [BOX, 3], [box(5, 45), 5], [200, 7]] as const) {
      const fit = fitCounterDetailsTable(h, rows, 0, wide, 'ja-JP');
      tiers.add(fit.tier);
      expect(fit.px.unit).toBeLessThan(fit.px.amount);
      expect(fit.px.unit).toBeLessThan(fit.px.net);
    }
    expect([...tiers].sort()).toEqual(['card', 'l', 'm', 's']);
  });
  it('🔴 C: 表頭の単位は全行が同じときだけ（本と kg が混ざれば出さない）', () => {
    expect(counterDetailsHeadUnit([{ netWeight: '940.0kg' }, { netWeight: '12.5kg' }])).toBe('kg');
    expect(counterDetailsHeadUnit([{ netWeight: '940.0kg' }, { netWeight: '3本' }])).toBe('');
    expect(counterDetailsHeadUnit([{ netWeight: '3本' }])).toBe('本');
    expect(counterDetailsHeadUnit([{ netWeight: '' }, {}])).toBe('');
    expect(counterDetailsHeadUnit([])).toBe('');
  });
  it('🔴 D 11-24: 表頭の 2 行目は 12px 固定。入らない狭い柱だけ単位を外して税の区分を残す', () => {
    expect(counterDetailsHeadSub('円/kg・税込', '税込', 100)).toBe('円/kg・税込');
    expect(counterDetailsHeadSub('¥/kg incl. tax', 'incl. tax', 100)).toBe('¥/kg incl. tax');
    expect(counterDetailsHeadSub('¥/kg incl. tax', 'incl. tax', 66)).toBe('incl. tax');
    /* 見積りは実の字幅より小さくしない（入ると言えば必ず入る側）: 「/」は英字並み・和文の「・」は全角 */
    expect(counterHeadSubEm('¥/kg incl. tax')).toBeCloseTo(7.5, 5);
    expect(counterHeadSubEm('円/kg・税込')).toBeCloseTo(5.8, 5);
    expect(counterHeadSubEm('日元/kg·含税')).toBeCloseTo(6.1, 5);
  });
  it('🔴 D 11-24 守衛: 表頭の 2 行目は三か国語・仕入/販売とも 11px 以上で 1 行に入る（iPad の柱では単位も税も全部出る）', () => {
    expect(DETAILS_HEAD_SUB_PX).toBeGreaterThanOrEqual(11);
    const fill = (tpl: string, v: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');
    const ipad = [counterDetailsPageLayout(984, 655), counterDetailsPageLayout(877, 577)];
    const small = [counterDetailsPageLayout(722, 510), counterDetailsPageLayout(600, 500)];
    let checked = 0;
    for (const [locale, m] of [['ja-JP', jaJP], ['zh-CN', zhCN], ['en-US', enUS]] as const) {
      for (const sale of [false, true]) {
        const tax = m[sale ? 'counterTablet.details.headTaxExcl' : 'counterTablet.details.headTaxIncl'];
        for (const unit of ['kg', '本']) {
          const full = fill(m['counterTablet.details.headUnitTax'], { unit: fill(m['counterTablet.details.unitPricePer'], { unit }), tax });
          expect(full).toContain(tax);
          for (const layout of [...ipad, ...small]) {
            const { widths } = fitCounterDetailsTable(373, 7, 0, layout, locale);
            const sub = counterDetailsHeadSub(full, tax, widths.unit, CELL_PAD_X);
            /* 12px のまま 1 行に入る（縮めない・折らない） */
            expect(counterHeadSubEm(sub) * DETAILS_HEAD_SUB_PX).toBeLessThanOrEqual(widths.unit - CELL_PAD_X);
            expect(counterTextEm(tax) * DETAILS_HEAD_SUB_PX).toBeLessThanOrEqual(widths.amount - AMOUNT_PAD_X);
            expect(counterTextEm(unit) * DETAILS_HEAD_SUB_PX).toBeLessThanOrEqual(widths.net - CELL_PAD_X);
            expect(sub).toContain(tax);
            if (ipad.includes(layout)) expect(sub).toBe(full);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(3 * 2 * 2 * 4);
  });
  it('🔴 磨き①: 表頭を 2 行にしても 7 行は m の段のまま（裁定 232 の箱 373）', () => {
    expect(DETAILS_TABLE_HEAD_H).toBeGreaterThanOrEqual(15 + 13 + 16);
    const fit = fitCounterDetailsTable(373, 7, 0, wide, 'ja-JP');
    expect(fit.tier).toBe('m');
    expect(fit.rowH * 7).toBeLessThanOrEqual(373 - 3 - DETAILS_TABLE_HEAD_H);
  });
  it('🔴 A: 品名＋内訳の塊を行の中で上下中央へ・測れない／入り切らない便は 0', () => {
    expect(counterDetailsRowPad(132, 60)).toBe(36);
    expect(counterDetailsRowPad(132, 0)).toBe(0);
    expect(counterDetailsRowPad(48, 70)).toBe(0);
  });
});

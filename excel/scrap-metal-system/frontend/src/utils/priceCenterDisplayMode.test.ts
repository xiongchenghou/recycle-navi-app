import { describe, expect, it } from 'vitest';
import type { ProductPriceCenterItem } from '../api/priceCenter';
import {
  DISPLAY_MODE_OPTIONS,
  centerSyncText,
  displayModeDraftError,
  displayModePatch,
  isSyncTrouble,
  itemSyncText,
  normalizeDisplayMode,
  pollDelayMs,
  websiteCurrentText,
  websitePreviewText,
} from './priceCenterDisplayMode';

function item(overrides: Partial<ProductPriceCenterItem> = {}): ProductPriceCenterItem {
  return {
    productId: 1, canonicalCode: 'prod-00001', name: '鉄くず', price: 43, unit: 'kg',
    category: '鉄', internalActive: true, rowVersion: 1, websitePublicActive: true,
    displayNameJa: null, websiteCategory: null, websiteSortOrder: 10,
    websiteItemId: 'x', websitePriceLow: 43, websitePriceHigh: 43, websiteActive: true,
    websiteOrderRequestedActive: true, websiteReasonCode: 'active',
    image: null, imageStatus: 'missing', adminUrl: null, syncedAt: null,
    ...overrides,
  };
}

describe('展示方式の正規化と選択肢', () => {
  it('4 モードを提供し、未知・null は reference へ倒す', () => {
    expect(DISPLAY_MODE_OPTIONS.map(option => option.value))
      .toEqual(['reference', 'highest', 'range', 'quote']);
    expect(normalizeDisplayMode(null)).toBe('reference');
    expect(normalizeDisplayMode(undefined)).toBe('reference');
    expect(normalizeDisplayMode('market')).toBe('reference');
    expect(normalizeDisplayMode('quote')).toBe('quote');
  });
});

describe('range 下書きの検証と patch 化', () => {
  it('range 以外は区間なしで常に有効、patch の区間は null', () => {
    const patch = displayModePatch({ displayMode: 'quote', priceLow: '', priceHigh: '' });
    expect(patch).toEqual({ displayMode: 'quote', priceLow: null, priceHigh: null });
  });

  it('range の欠値・小数・0円・逆転・上界+1 を利用者向け文言で拒む', () => {
    for (const [low, high] of [['', '900'], ['400', ''], ['4.5', '900'], ['0', '900'], ['900', '400'], ['1', '100000000']]) {
      expect(displayModeDraftError({ displayMode: 'range', priceLow: low, priceHigh: high }),
        `${low}〜${high}`).not.toBeNull();
    }
    expect(displayModePatch({ displayMode: 'range', priceLow: '400', priceHigh: '400' }))
      .toEqual({ displayMode: 'range', priceLow: 400, priceHigh: 400 });
  });
});

describe('官网表示のプレビューと回执文言', () => {
  it('4 モードそれぞれの見え方を下書きから組み立てる', () => {
    expect(websitePreviewText({ displayMode: 'reference', priceLow: '', priceHigh: '' }, 43, 'kg')).toBe('参考 ¥43/kg');
    expect(websitePreviewText({ displayMode: 'highest', priceLow: '', priceHigh: '' }, 43, 'kg')).toBe('最高 ¥43/kg');
    expect(websitePreviewText({ displayMode: 'range', priceLow: '400', priceHigh: '900' }, 43, 'kg')).toBe('¥400〜¥900/kg');
    expect(websitePreviewText({ displayMode: 'quote', priceLow: '', priceHigh: '' }, 43, 'kg')).toBe('要相談（価格は表示されません）');
  });

  it('回执は官网が投影したモードで読む（quote は数字を出さない）', () => {
    expect(websiteCurrentText(item({ websiteDisplayMode: 'quote' }))).toBe('要相談（価格非表示）');
    expect(websiteCurrentText(item({ websiteDisplayMode: 'range', websitePriceLow: 400, websitePriceHigh: 900 })))
      .toBe('400円〜900円/kg');
    expect(websiteCurrentText(item())).toBe('43円/kg');
    expect(websiteCurrentText(item({ websitePriceLow: null, websitePriceHigh: null, websiteDisplayMode: null })))
      .toBe('未取得');
  });
});

describe('行級同期文言（V67 隔離）', () => {
  it('商品自身の MISMATCH が最優先で、コード別の業務文言になる', () => {
    expect(itemSyncText(item({ projectionState: 'MISMATCH', mismatchCode: 'PRICE_MISMATCH' }), 'CONFIRMED'))
      .toBe('价格与官网不一致');
    expect(itemSyncText(item({ projectionState: 'MISMATCH', mismatchCode: 'DISPLAY_MODE_MISMATCH' }), 'RETRYING'))
      .toBe('展示方式未生效');
    expect(itemSyncText(item({ projectionState: 'MISMATCH', mismatchCode: 'SOMETHING_NEW' }), 'CONFIRMED'))
      .toBe('与官网不一致');
  });

  it('全局 RETRYING でも回执のある行は前回の業務状態を保つ（全行「待重试」の廃止）', () => {
    expect(itemSyncText(item(), 'RETRYING')).toBe('已同步');
    expect(itemSyncText(item({ websiteReasonCode: 'invalid_price' }), 'RETRYING')).toBe('价格无效，官网隐藏');
  });

  it('回执が一度も無い商品だけが全局状態へ回落する', () => {
    const fresh = item({ websiteReasonCode: null, projectionState: undefined });
    expect(itemSyncText(fresh, 'RETRYING')).toBe('待官网确认');
    expect(itemSyncText(fresh, 'SYNCING')).toBe('同步确认中');
    expect(itemSyncText(fresh, 'CONFIRMED')).toBe('状态待确认');
  });

  it('「同步异常」は MISMATCH と隠れ系 reason だけを拾う', () => {
    expect(isSyncTrouble(item())).toBe(false);
    expect(isSyncTrouble(item({ projectionState: 'MISMATCH' }))).toBe(true);
    expect(isSyncTrouble(item({ websiteReasonCode: 'inactive_source' }))).toBe(true);
    expect(isSyncTrouble(item({ websiteReasonCode: 'requested_inactive' }))).toBe(false);
  });
});

describe('全局バッジと轮询退避', () => {
  it('逐品失配つき CONFIRMED は件数を明示する', () => {
    expect(centerSyncText('CONFIRMED', null, 0)).toBe('官网同步完成');
    expect(centerSyncText('CONFIRMED', 'PRODUCT_PROJECTION_MISMATCH', 3)).toBe('官网同步完成（3件要確認）');
    expect(centerSyncText('RETRYING', 'TRANSPORT_ERROR', 0)).toBe('暂未确认，系统会自动重试');
    expect(centerSyncText('SYNCING', null, 0)).toBe('已保存·同步中');
  });

  it('退避間隔は 1.5s から倍々で 30s を上限とする（旧: 1.5s 固定の永久連打）', () => {
    expect([0, 1, 2, 3, 4, 5, 99].map(pollDelayMs))
      .toEqual([1_500, 3_000, 6_000, 12_000, 24_000, 30_000, 30_000]);
  });
});

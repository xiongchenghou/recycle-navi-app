import { describe, expect, it, beforeEach } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import { parsePriceCenterTemplateCsv, priceCenterTemplateCsv } from './priceCenterTemplate';

// 文言は画面の言語で出る。ここは日本語の文言を見る
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));

describe('官网价格中心 CSV 模板', () => {
  it('从当前商品生成带身份与行版本校验列、但只让价格和公开状态可改的完整行', () => {
    const csv = priceCenterTemplateCsv([{
      productId: 1,
      canonicalCode: 'prod-00001',
      name: '鉄くず',
      price: 43,
      unit: 'kg',
      category: '鉄',
      internalActive: true,
      rowVersion: 4,
      websitePublicActive: true,
      displayNameJa: null,
      websiteCategory: null,
      websiteSortOrder: 10,
      websiteItemId: null,
      websitePriceLow: null,
      websitePriceHigh: null,
      websiteActive: null,
      websiteOrderRequestedActive: null,
      websiteReasonCode: null,
      image: null,
      imageStatus: 'missing',
      adminUrl: null,
      syncedAt: null,
    }]);

    expect(csv).toBe('\ufeff商品コード,商品名（変更不可）,単位（変更不可）,内部状態（変更不可）,価格（円）,官网公开（公開/非公開）,行バージョン（変更不可）\r\n'
      + 'prod-00001,鉄くず,kg,有効,43,公開,4\r\n');
  });

  it('只接受固定表头并还原上传预检需要的身份、价格、公开和行版本字段', () => {
    const rows = parsePriceCenterTemplateCsv('\ufeff商品コード,商品名（変更不可）,単位（変更不可）,内部状態（変更不可）,価格（円）,官网公开（公開/非公開）,行バージョン（変更不可）\r\n'
      + 'prod-00001,鉄くず,kg,有効,44,非公開,4\r\n');

    expect(rows).toEqual([{
      canonicalCode: 'prod-00001', name: '鉄くず', unit: 'kg', internalActive: true,
      price: 44, websitePublicActive: false, rowVersion: 4,
    }]);
  });

  it('拒绝被修改过的表头，而不是猜测列的含义', () => {
    expect(() => parsePriceCenterTemplateCsv('商品コード,価格\nprod-00001,44\n'))
      .toThrow('テンプレートの列名');
  });
});

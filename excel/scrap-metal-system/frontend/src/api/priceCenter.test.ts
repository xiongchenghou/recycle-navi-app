import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

const getMock = vi.fn();
const patchMock = vi.fn();
const postMock = vi.fn();

vi.mock('./client', () => ({
  default: {
    get: (...args: unknown[]) => getMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));

import { priceCenterApi, type PriceCenterView } from './priceCenter';

beforeEach(() => {
  getMock.mockReset();
  patchMock.mockReset();
  postMock.mockReset();
  getMock.mockResolvedValue({ data: {} });
  patchMock.mockResolvedValue({ data: {} });
  postMock.mockResolvedValue({ data: {} });
});

describe('priceCenterApi — 現行 backend 契約', () => {
  it('固定 18 項の CenterView を GET /price-center/items から読む', async () => {
    await priceCenterApi.getItems();
    expect(getMock).toHaveBeenCalledWith('/price-center/items');
  });

  it('価格と公開希望を一度の PATCH で保存する', async () => {
    await priceCenterApi.patchItem(42, { price: 650, websitePublicActive: true });
    expect(patchMock).toHaveBeenCalledWith('/price-center/items/42', {
      price: 650,
      websitePublicActive: true,
    });
  });

  it('再同期は単品 URL ではなく POST /price-center/sync の完全快照入口だけを使う', async () => {
    await priceCenterApi.sync();
    expect(postMock).toHaveBeenCalledWith('/price-center/sync', undefined, { timeout: LONG_API_TIMEOUT_MS });
  });

  it('CenterView 型は nullable な website/internal を含む backend の全フィールドを保持する', () => {
    const view: PriceCenterView = {
      syncStatus: 'RETRYING',
      lastErrorCode: 'TRANSPORT_ERROR',
      lastErrorSummary: '接続を確認しています',
      mappingReady: false,
      mappingVersion: null,
      mappingReason: 'MAPPING_VERSION_MISSING',
      items: [{
        publicItemId: '00000000-0000-0000-0000-000000000001',
        slug: 'iron-scrap',
        nameJa: '鉄くず',
        displayMode: 'highest',
        unit: 'kg',
        sortOrder: 1,
        internal: null,
        mapping: { mappingVersion: null, status: 'MAPPING_VERSION_MISSING' },
        website: null,
      }],
    };
    expect(view.items[0].internal).toBeNull();
    expect(view.items[0].website).toBeNull();
  });
});

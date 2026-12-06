import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('./client', () => ({ default: client }));
import { saleDeductionTendencyApi } from './saleDeductionTendency';

beforeEach(() => client.get.mockReset());

describe('売鉄 G の問い合わせ（裁定 282〔仮番〕）', () => {
  it('品名は 1 つずつ同じ名前の引数で送る。半角カンマ・全角カンマ・読点を含む品名も 1 つのまま', () => {
    saleDeductionTendencyApi.get({ customerId: 7, buyer: '架空メタル商会', before: '2026-11-14', products: ['架空銅線,被覆', '架空銅線，被覆', '架空銅線、被覆'] });
    const params = client.get.mock.calls[0][1].params as URLSearchParams;
    expect(params.getAll('products')).toEqual(['架空銅線,被覆', '架空銅線，被覆', '架空銅線、被覆']);
    expect(params.toString()).toContain('products=%E6%9E%B6%E7%A9%BA%E9%8A%85%E7%B7%9A%2C%E8%A2%AB%E8%A6%86');
    expect(params.get('customerId')).toBe('7');
    expect(params.has('buyer')).toBe(false);
  });

  it('顧客の無い組は名前で聞く', () => {
    saleDeductionTendencyApi.get({ customerId: null, buyer: '架空メタル商会', before: '2026-11-14', products: [] });
    const params = client.get.mock.calls[0][1].params as URLSearchParams;
    expect(params.get('buyer')).toBe('架空メタル商会');
    expect(params.getAll('products')).toEqual([]);
  });
});

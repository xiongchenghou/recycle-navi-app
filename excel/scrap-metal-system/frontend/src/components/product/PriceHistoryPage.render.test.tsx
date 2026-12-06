// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceHistoryPage from './PriceHistoryPage';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useProductStore } from '../../stores/useProductStore';
import type { PriceHistory, Product } from '../../types';
import { jstToday, presetPeriod } from '../../utils/priceHistoryStats';

const api = vi.hoisted(() => ({
  getProductChangesBetween: vi.fn(),
  getRecentProductChanges: vi.fn(),
  merges: vi.fn(),
}));
vi.mock('../../api/products', () => ({ productApi: api }));

let seq = 0;
const row = (productId: number, productName: string, createdAt: string, changeType: PriceHistory['changeType'],
  oldPrice: number, newPrice: number, extra: Partial<PriceHistory> = {}): PriceHistory => ({
  id: ++seq, productId, productName, oldPrice, newPrice, changeType, createdAt, ...extra,
});
const daysAgo = (n: number, time = '10:00:00') => {
  const d = new Date(`${jstToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return `${d.toISOString().slice(0, 10)}T${time}`;
};

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'zh-CN' });
  useProductStore.setState({
    products: [{ id: 1, name: '砲金', category: '銅' }, { id: 2, name: '真鍮', category: '銅' }] as Product[],
    fetchProducts: vi.fn(async () => {}),
  });
  api.getProductChangesBetween.mockResolvedValue({ data: [
    row(1, '砲金', daysAgo(5, '09:00:00'), 'MANUAL', 1200, 1250, { operatorName: '熊' }),
    row(2, '真鍮', daysAgo(5, '09:30:00'), 'MANUAL', 900, 880, { operatorName: '佐藤' }),
    row(1, '砲金', daysAgo(2, '11:00:00'), 'MANUAL', 1250, 1260, { operatorName: '熊' }),
    row(1, '砲金', daysAgo(2, '11:00:04'), 'MANUAL', 1260, 1250, { operatorName: '熊', changeSource: 'UNDO' }),
    row(2, '真鍮', daysAgo(1), 'RENAME', 880, 880, { changeReason: '名称変更' }),
  ] });
  api.getRecentProductChanges.mockResolvedValue({ data: [] });
  api.merges.mockResolvedValue({ data: [] });
});
afterEach(cleanup);

describe('调价历史页（D 稿 DdU9utkG ③）', () => {
  it('按商品：動いた商品だけ・回数（取り消しの一対は数えない）・期初→期末・合計の一行', async () => {
    render(<PriceHistoryPage />);
    const table = await screen.findByTestId('price-page-products');
    const p30 = presetPeriod('30', jstToday());
    expect(api.getProductChangesBetween).toHaveBeenCalledWith(p30.from, p30.to);
    const rows = within(table).getAllByTestId('price-page-product-row');
    // どちらも 1 回（砲金の 2 日前は取り消しの一対）→ 最近の変更が先
    expect(rows.map(r => r.textContent?.slice(0, 2))).toEqual(['真鍮', '砲金']);
    expect(rows[1].textContent).toContain('1,200 → 1,250');
    expect(rows[1].textContent).toContain('銅');
    expect(screen.getByTestId('price-page-total').textContent).toMatch(/改价 2 次 · 2 个商品 · 1 个调价日/);

    fireEvent.click(within(rows[1]).getByRole('button', { name: '砲金' }));
    expect(screen.getAllByText('已撤销')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('price-page-sort-last'));
    expect(within(screen.getByTestId('price-page-products')).getAllByTestId('price-page-product-row')[0].textContent).toContain('真鍮');
    fireEvent.change(screen.getByTestId('price-page-search'), { target: { value: '真' } });
    expect(within(screen.getByTestId('price-page-products')).getAllByTestId('price-page-product-row')).toHaveLength(1);
    expect(screen.getByTestId('price-page-total').textContent).toMatch(/改价 1 次 · 1 个商品 · 1 个调价日/);
    fireEvent.change(screen.getByTestId('price-page-search'), { target: { value: '鉄' } });
    expect(screen.getByText('没有符合的商品。')).toBeTruthy();
    expect(screen.getByTestId('price-page-total').textContent).toMatch(/改价 0 次 · 0 个商品 · 0 个调价日/);
  });

  it('按调价日：日ごとに 時間・誰・何商品・上げ下げ、開くと各行', async () => {
    render(<PriceHistoryPage />);
    await screen.findByTestId('price-page-products');
    fireEvent.click(screen.getByTestId('price-hist-view-day'));
    const days = screen.getAllByTestId('price-page-day-row');
    expect(days).toHaveLength(1);
    expect(days[0].textContent).toContain('09:00〜09:30');
    expect(days[0].textContent).toContain('熊·佐藤');
    expect(days[0].textContent).toContain('改了 2 个');
    fireEvent.click(days[0]);
    expect(screen.getByText('真鍮')).toBeTruthy();
    expect(api.getProductChangesBetween).toHaveBeenCalledTimes(1);
  });

  it('期間を替えると取り直し、全部变更は従来の流水をそのまま出す', async () => {
    render(<PriceHistoryPage />);
    await screen.findByTestId('price-page-products');
    fireEvent.click(screen.getByTestId('price-period-all'));
    await screen.findByTestId('price-page-products');
    expect(api.getProductChangesBetween).toHaveBeenLastCalledWith(undefined, jstToday());
    fireEvent.click(screen.getByTestId('price-hist-view-all'));
    expect(await screen.findByText('商品变更历史')).toBeTruthy();
    expect(api.getRecentProductChanges).toHaveBeenCalled();
  });

  it('按调价日：1 回きりの日は「11:00〜11:00」と書かず時刻を 1 つだけ', async () => {
    api.getProductChangesBetween.mockResolvedValue({ data: [row(1, '砲金', daysAgo(3, '11:00:00'), 'MANUAL', 1200, 1210)] });
    render(<PriceHistoryPage />);
    await screen.findByTestId('price-page-products');
    fireEvent.click(screen.getByTestId('price-hist-view-day'));
    const day = screen.getByTestId('price-page-day-row');
    expect(day.textContent).toContain('11:00');
    expect(day.textContent).not.toContain('〜');
  });

  it('期間に調価が無ければそう言う', async () => {
    api.getProductChangesBetween.mockResolvedValue({ data: [row(2, '真鍮', daysAgo(1), 'RENAME', 880, 880)] });
    render(<PriceHistoryPage />);
    expect(await screen.findByText('这段时间没有调过价。')).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProductPriceHistory from './ProductPriceHistory';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { PriceHistory } from '../../types';
import { jstToday } from '../../utils/priceHistoryStats';

const api = vi.hoisted(() => ({ getPriceHistoryBetween: vi.fn() }));
vi.mock('../../api/products', () => ({ productApi: api }));

let seq = 0;
const row = (createdAt: string, changeType: PriceHistory['changeType'], oldPrice: number, newPrice: number,
  extra: Partial<PriceHistory> = {}): PriceHistory => ({
  id: ++seq, productId: 7, productName: '砲金', oldPrice, newPrice, changeType, createdAt, operatorName: '熊', ...extra,
});
/** 今日から n 日前の JST の日付（期間の札は今日基準なので、行の日付も今日から作る） */
const daysAgo = (n: number, time = '10:00:00') => {
  const d = new Date(`${jstToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return `${d.toISOString().slice(0, 10)}T${time}`;
};

beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'zh-CN' }); });
afterEach(cleanup);

describe('単品の調価履歴（D 稿 DdU9utkG ②）', () => {
  it('30 天：本当に変わった回数・調価日・期初→期末を出し、取り消しの一対は「已撤销」で数えない', async () => {
    api.getPriceHistoryBetween.mockResolvedValue({ data: [
      row(daysAgo(60), 'MANUAL', 1100, 1200),
      row(daysAgo(10), 'MANUAL', 1200, 1250, { changeSource: 'BOARD' }),
      row(daysAgo(10, '10:00:05'), 'MANUAL', 1250, 1200, { changeSource: 'UNDO' }),
      row(daysAgo(5), 'MANUAL', 1200, 1240, { changeSource: 'SELECTOR' }),
      row(daysAgo(3), 'RENAME', 1240, 1240, { changeReason: '名称変更: 砲金 → 砲金A' }),
      row(daysAgo(2), 'RELATION', 1240, 1230),
    ] });
    render(<ProductPriceHistory productId={7} currentBuy={1230} currentSale={null} />);
    const summary = await screen.findByTestId('price-hist-summary');
    expect(api.getPriceHistoryBetween).toHaveBeenCalledWith(7, '1970-01-01', jstToday());
    expect(summary.textContent).toContain('2 次');
    expect(summary.textContent).toContain('2 个调价日');
    expect(summary.textContent).toMatch(/1,200 → 1,230/);
    const rows = screen.getAllByTestId('price-hist-row');
    expect(rows).toHaveLength(4);
    expect(rows.filter(r => r.textContent?.includes('已撤销'))).toHaveLength(2);
    expect(rows[0].textContent).toContain('联动');
    expect(rows[1].textContent).toContain('开单页');
    expect(screen.queryByTestId('price-hist-meta')).toBeNull();
    expect(screen.getByTestId('price-step-chart')).toBeTruthy();

    fireEvent.click(screen.getByTestId('price-hist-show-meta'));
    expect(screen.getAllByTestId('price-hist-meta')).toHaveLength(1);

    // 90 天に広げると 60 日前の 1 回も入る
    fireEvent.click(screen.getByTestId('price-period-90'));
    expect(screen.getByTestId('price-hist-summary').textContent).toContain('3 次');
    expect(api.getPriceHistoryBetween).toHaveBeenCalledTimes(1);
  });

  it('期間に動きが無ければ「没调过价，一直是 X 円」と言い、走勢図は出さない', async () => {
    api.getPriceHistoryBetween.mockResolvedValue({ data: [row(daysAgo(100), 'MANUAL', 900, 950)] });
    render(<ProductPriceHistory productId={7} currentBuy={950} currentSale={null} />);
    const none = await screen.findByTestId('price-hist-none');
    expect(none.textContent).toContain('没调过价，一直是 950 日元');
    expect(screen.queryByTestId('price-step-chart')).toBeNull();
  });

  it('售价：SALE_PRICE 行の数値で数え、売値を一度も設定していない商品はそう言う', async () => {
    api.getPriceHistoryBetween.mockResolvedValue({ data: [
      row(daysAgo(4), 'SALE_PRICE', 1000, 1000, { oldSalePrice: 1300, newSalePrice: 1350 }),
      row(daysAgo(2), 'MANUAL', 1000, 1050),
    ] });
    render(<ProductPriceHistory productId={7} currentBuy={1050} currentSale={1350} />);
    await screen.findByTestId('price-hist-summary');
    fireEvent.click(screen.getByTestId('price-side-sale'));
    const summary = screen.getByTestId('price-hist-summary');
    expect(summary.textContent).toContain('1 次');
    expect(summary.textContent).toMatch(/1,300 → 1,350/);
    expect(within(screen.getAllByTestId('price-hist-row')[0]).getByText(/1,300 →/)).toBeTruthy();

    cleanup();
    api.getPriceHistoryBetween.mockResolvedValue({ data: [row(daysAgo(2), 'MANUAL', 1000, 1050)] });
    render(<ProductPriceHistory productId={8} currentBuy={1050} currentSale={null} />);
    await screen.findByTestId('price-hist-summary');
    fireEvent.click(screen.getByTestId('price-side-sale'));
    expect(screen.getByTestId('price-hist-no-sale').textContent).toContain('还没设过售价');
  });

  it('涨は赤い ▲・跌は青い ▼ で矢印だけに色（数字は無彩・配色宪法）', async () => {
    api.getPriceHistoryBetween.mockResolvedValue({ data: [
      row(daysAgo(3), 'MANUAL', 1000, 1100),
      row(daysAgo(1), 'MANUAL', 1100, 1050),
    ] });
    render(<ProductPriceHistory productId={7} currentBuy={1050} currentSale={null} />);
    await screen.findByTestId('price-hist-summary');
    const [down, up] = screen.getAllByTestId('price-hist-row');
    const arrowDown = within(down).getByText('▼');
    const arrowUp = within(up).getByText('▲');
    expect(arrowDown.className).toContain('text-blue-500');
    expect(arrowUp.className).toContain('text-red-500');
    expect(arrowUp.parentElement?.className ?? '').not.toMatch(/text-(red|blue|green)/);
    // 読み上げ用の +/−（sr-only＝absolute）が横スクロールの表から抜けないよう、包む側が位置の基準になる
    expect(arrowUp.parentElement?.className ?? '').toMatch(/\brelative\b/);
  });

  it('期間中ずっと同じ値（未設定から一度だけ設定）なら走勢図の目盛りは 1 つ', async () => {
    api.getPriceHistoryBetween.mockResolvedValue({ data: [
      row(daysAgo(4), 'SALE_PRICE', 1000, 1000, { oldSalePrice: null, newSalePrice: 230 }),
    ] });
    render(<ProductPriceHistory productId={7} currentBuy={1000} currentSale={230} />);
    await screen.findByTestId('price-hist-none');
    fireEvent.click(screen.getByTestId('price-side-sale'));
    expect(screen.getAllByTestId('price-step-axis').map(t => t.textContent)).toEqual(['230']);
  });

  it('「显示改名等」を付けても、もう一方の価格の行は「未设定 → 未设定」で出さない（Codex P2 #1777）', async () => {
    api.getPriceHistoryBetween.mockResolvedValue({ data: [
      row(daysAgo(4), 'SALE_PRICE', 1000, 1000, { oldSalePrice: 1300, newSalePrice: 1350 }),
      row(daysAgo(3), 'MANUAL', 1000, 1050),
      row(daysAgo(2), 'RENAME', 1050, 1050, { changeReason: '名称変更: 砲金 → 砲金A' }),
    ] });
    render(<ProductPriceHistory productId={7} currentBuy={1050} currentSale={1350} />);
    await screen.findByTestId('price-hist-summary');
    fireEvent.click(screen.getByTestId('price-hist-show-meta'));
    // 买价：MANUAL 1 行＋改名 1 行。売値の行は入らない
    expect(screen.getAllByTestId('price-hist-row').map(r => r.textContent).join('|')).not.toContain('1,300');
    expect(screen.getAllByTestId('price-hist-row')).toHaveLength(1);
    expect(screen.getAllByTestId('price-hist-meta')).toHaveLength(1);
    // 售价：SALE_PRICE 1 行＋改名 1 行。買値だけの MANUAL は入らない
    fireEvent.click(screen.getByTestId('price-side-sale'));
    expect(screen.getAllByTestId('price-hist-row')).toHaveLength(1);
    expect(screen.getAllByTestId('price-hist-row')[0].textContent).toContain('1,300');
    expect(screen.getAllByTestId('price-hist-meta')).toHaveLength(1);
    expect(screen.queryByText(/未设定 → 未设定/)).toBeNull();
  });

  // 開単の選品窓の旧い小窓（ProductHistoryList）が守っていた 2 件をこちらへ移した（PR4・小窓はこの部品に置き換え）
  it('A の遅れた応答は B の下に出ない', async () => {
    let resolveA!: (value: { data: PriceHistory[] }) => void;
    api.getPriceHistoryBetween
      .mockReturnValueOnce(new Promise(resolve => { resolveA = resolve; }))
      .mockResolvedValueOnce({ data: [row(daysAgo(5), 'MANUAL', 500, 520, { productId: 8 })] });
    const { rerender } = render(<ProductPriceHistory productId={7} currentBuy={1230} currentSale={null} />);
    rerender(<ProductPriceHistory productId={8} currentBuy={520} currentSale={null} />);
    expect((await screen.findByTestId('price-hist-summary')).textContent).toContain('520');
    await act(async () => resolveA({ data: [row(daysAgo(5), 'MANUAL', 1100, 1230)] }));
    expect(screen.getByTestId('price-hist-summary').textContent).not.toContain('1,230');
    expect(screen.getByTestId('price-hist-summary').textContent).toContain('520');
  });
  it('B を読み始めたら A はすぐ消して「読み込み中」', async () => {
    api.getPriceHistoryBetween
      .mockResolvedValueOnce({ data: [row(daysAgo(5), 'MANUAL', 1100, 1230)] })
      .mockReturnValueOnce(new Promise(() => {}));
    const { rerender } = render(<ProductPriceHistory productId={7} currentBuy={1230} currentSale={null} />);
    await screen.findByTestId('price-hist-summary');
    rerender(<ProductPriceHistory productId={8} currentBuy={520} currentSale={null} />);
    expect(screen.queryByTestId('price-hist-summary')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
  });
  it('読めなければ「重试」で取り直す', async () => {
    api.getPriceHistoryBetween.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: [] });
    render(<ProductPriceHistory productId={7} currentBuy={100} currentSale={null} />);
    fireEvent.click(await screen.findByRole('button', { name: '重试' }));
    expect(await screen.findByTestId('price-hist-none')).toBeTruthy();
    expect(api.getPriceHistoryBetween).toHaveBeenCalledTimes(2);
  });
});

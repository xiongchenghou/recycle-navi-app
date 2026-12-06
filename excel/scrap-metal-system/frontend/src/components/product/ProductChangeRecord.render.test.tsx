// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ProductChangeRecord from './ProductChangeRecord';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { PriceHistory } from '../../types';
const row: PriceHistory = { id: 1, productId: 2, productName: '試験長品名'.repeat(10), oldPrice: 100, newPrice: 100, changeType: 'RENAME', createdAt: '2026-09-06T12:00:00', changeReason: '名称変更: 旧名称 → 新名称\n理由の全文' };
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' })); afterEach(cleanup);
describe('shared audit row semantics', () => {
  it.each(['RENAME', 'CATEGORY'] as const)('%s shows exact audit reason, not a fictitious zero price move', type => {
    const { container } = render(<ProductChangeRecord history={{ ...row, changeType: type }} showProduct />);
    expect(screen.getByText('単価の変更なし')).toBeTruthy();
    expect(container.textContent).not.toContain('¥');
    expect(container.textContent).toContain(row.changeReason);
    expect(screen.getByRole('heading').textContent).toBe(row.productName);
  });
  it('SALE_PRICE shows only the sale-price reason: no fictitious ¥X → ¥X, no ±0, no buy-price note', () => {
    const { container } = render(<ProductChangeRecord history={{ ...row, changeType: 'SALE_PRICE', oldPrice: 1280, newPrice: 1280, changeReason: '売値: ¥1,300 → ¥1,350' }} />);
    expect(screen.getByText('売値変更')).toBeTruthy();
    expect(container.textContent).toContain('売値: ¥1,300 → ¥1,350');
    expect(container.textContent).not.toContain('¥1,280');
    expect(container.textContent).not.toContain('±0');
    expect(screen.queryByText('単価の変更なし')).toBeNull();
  });
  it('does not conceal a real price difference in a malformed metadata row', () => {
    render(<ProductChangeRecord history={{ ...row, newPrice: 125 }} />);
    expect(screen.queryByText('単価の変更なし')).toBeNull();
    expect(screen.getByText('¥125')).toBeTruthy();
  });
  it.each([0, -100])('does not invent a percentage for a zero/negative basis %s', oldPrice => {
    const { container } = render(<ProductChangeRecord history={{ ...row, changeType: 'MANUAL', oldPrice, newPrice: 125, changeReason: undefined }} />);
    expect(container.textContent).not.toContain('%');
    expect(container.textContent).toContain('差額');
  });
  it('shows dust changes and a large price without inferring kg from current master data', () => {
    const { container } = render(<ProductChangeRecord history={{ ...row, changeType: 'IMPORT', oldPrice: 100, newPrice: 12345678.5, oldDustRate: 3, newDustRate: 4 }} />);
    expect(screen.getByText('¥12,345,678.5')).toBeTruthy();
    expect(screen.getByText('ダスト率 3% → 4%')).toBeTruthy();
    expect(container.textContent).not.toContain('kg');
  });
  it('keeps unknown types distinct and missing audit details explicit', () => {
    render(<ProductChangeRecord history={{ ...row, changeType: 'OTHER_FUTURE' as PriceHistory['changeType'] }} />);
    expect(screen.getByText('その他（OTHER_FUTURE）')).toBeTruthy();
    expect(screen.queryByText('手動改価')).toBeNull();
  });
  it('makes missing metadata reason explicit and uses an operator placeholder', () => {
    render(<ProductChangeRecord history={{ ...row, changeReason: undefined }} />);
    expect(screen.getByText('変更内容の記録なし')).toBeTruthy();
    expect(screen.getByText('操作員 · —')).toBeTruthy();
  });
  it.each([['ja-JP', '名称変更'], ['zh-CN', '名称变更'], ['en-US', 'Rename']] as const)('translates only UI in %s, retaining business audit text', (locale, label) => {
    useLayoutStore.setState({ locale });
    const { container } = render(<ProductChangeRecord history={row} />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(container.textContent).toContain(row.changeReason);
  });
});

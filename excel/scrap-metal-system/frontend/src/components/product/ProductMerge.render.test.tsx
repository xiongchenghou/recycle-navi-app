// @vitest-environment jsdom
// 商品の統合（大王 2026-11-16・草稿 NB7L2YDeM9utF8ShHiA9ve）: 「两处都放」＝要確認の行にも統合…・削除、「做「恢复」钮」＝変更記録の「元に戻す」
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AutoCreatedProductsPanel from './AutoCreatedProductsPanel';
import PriceHistoryPanel from './PriceHistoryPanel';
import { useProductStore } from '../../stores/useProductStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { translate } from '../../i18n';
import type { AutoCreatedProduct, PriceHistory, Product } from '../../types';

const productApi = vi.hoisted(() => ({
  getAutoCreated: vi.fn(), usageCounts: vi.fn(), delete: vi.fn(), confirmAutoCreated: vi.fn(),
  mergePreview: vi.fn(), mergeInto: vi.fn(), merges: vi.fn(), restoreMerge: vi.fn(), getRecentProductChanges: vi.fn(),
}));
vi.mock('../../api/products', () => ({ productApi }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const ja = (key: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ja-JP', key, p);
const auto = (id: number, name: string): AutoCreatedProduct => ({ id, name, category: '銅類', unitPrice: 900, dustRate: 0, createdFromSlipNo: 100100 + id, createdAt: '2026-11-15T10:00:00' } as AutoCreatedProduct);
const right = { id: 1, name: 'ピカ線', category: '銅類', unitPrice: 1200, dustRate: 0, isActive: true } as Product;

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorName: '大王' });
  useProductStore.setState({ products: [right], categories: [], fetchProducts: vi.fn() });
  productApi.getAutoCreated.mockResolvedValue({ data: [auto(7, 'ピカ腺'), auto(8, 'ピカせん')] });
  productApi.usageCounts.mockResolvedValue({ data: { 7: 3 } });
});
afterEach(() => { cleanup(); });

/** 表（md 以上）とカード（狭幅）の両方が jsdom に描かれるので、表の中だけを見る */
const table = async () => within(await screen.findByRole('table'));

describe('要確認の行: 確定・統合…・削除（両方に置く）', () => {
  it('使った行は削除が灰色で「伝票 n 枚で使用中」・使っていない行は消せる（その場で問いに替わる）', async () => {
    productApi.delete.mockResolvedValue({ data: {} });
    render(<AutoCreatedProductsPanel />);
    const tb = await table();
    await waitFor(() => expect(screen.getAllByTestId('auto-created-reason-7')[0].textContent).toBe(ja('autoCreated.usedShort', { n: '3' })));
    const dels = tb.getAllByRole('button', { name: ja('productBoard.del') }) as HTMLButtonElement[];
    expect(dels.map(b => b.disabled)).toEqual([true, false]);
    fireEvent.click(dels[1]);
    expect(productApi.delete).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('auto-created-reason-8')[0].textContent).toBe(ja('autoCreated.delQShort', { n: 'ピカせん' }));
    fireEvent.click(tb.getByRole('button', { name: ja('productBoard.doDel') }));
    await waitFor(() => expect(productApi.delete).toHaveBeenCalledWith(8));
  });

  it('「統合…」で同じ窓が開き、統合したら行が消える', async () => {
    productApi.mergePreview.mockResolvedValue({ data: {
      sourceId: 7, sourceName: 'ピカ腺', sourceCategory: '銅類', targetId: 1, targetName: 'ピカ線', targetCategory: '銅類',
      slipCount: 3, itemCount: 3, inventoryCount: 0, slips: [], blockers: [],
    } });
    productApi.mergeInto.mockResolvedValue({ data: { mergeId: 1, historyId: 5, sourceName: 'ピカ腺', targetName: 'ピカ線', slipCount: 3, itemCount: 3 } });
    render(<AutoCreatedProductsPanel />);
    const tb = await table();
    fireEvent.click(tb.getAllByRole('button', { name: ja('productBoard.mergeShort') })[0]);
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(within(dlg).getByTestId('merge-candidates')).getByRole('button', { name: /ピカ線/ }));
    await within(dlg).findByText(ja('mergeDlg.slips', { n: '3', m: '3' }));
    fireEvent.click(within(dlg).getByRole('button', { name: ja('mergeDlg.go', { n: 'ピカ線' }) }));
    await waitFor(() => expect(productApi.mergeInto).toHaveBeenCalledWith(7, 1));
    await waitFor(() => expect(screen.queryAllByDisplayValue('ピカ腺')).toHaveLength(0));
  });

  it('見積りが選んだ統合先と違う商品のものなら、統合の釦は押せない（見せた伝票と動かす先を食い違わせない）', async () => {
    useProductStore.setState({ products: [right, { ...right, id: 2, name: '並線' }] });
    productApi.mergePreview.mockResolvedValue({ data: {
      sourceId: 7, sourceName: 'ピカ腺', sourceCategory: '銅類', targetId: 2, targetName: '並線', targetCategory: '銅類',
      slipCount: 3, itemCount: 3, inventoryCount: 0, slips: [], blockers: [],
    } });
    render(<AutoCreatedProductsPanel />);
    const tb = await table();
    fireEvent.click(tb.getAllByRole('button', { name: ja('productBoard.mergeShort') })[0]);
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(within(dlg).getByTestId('merge-candidates')).getByRole('button', { name: /ピカ線/ }));
    await within(dlg).findByText(ja('mergeDlg.slips', { n: '3', m: '3' }));
    const go = within(dlg).getByRole('button', { name: ja('mergeDlg.go', { n: 'ピカ線' }) }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(go);
    expect(productApi.mergeInto).not.toHaveBeenCalled();
  });
});

describe('変更記録の「元に戻す」', () => {
  const row = (id: number, changeType: PriceHistory['changeType']): PriceHistory => ({
    id, productId: 1, productName: 'ピカ線', oldPrice: 1200, newPrice: 1200, changeType,
    changeReason: '統合: 「ピカ腺」をこの品目へ（伝票 3 枚・明細 3 行）', operatorName: '大王', createdAt: '2026-11-16T10:00:00',
  } as PriceHistory);
  const record = (restoredAt: string | null) => ({
    id: 11, sourceProductId: 7, sourceName: 'ピカ腺', targetProductId: 1, targetName: 'ピカ線', slipCount: 3, itemCount: 3,
    historyId: 50, mergedBy: '大王', mergedAt: '2026-11-16T10:00:00', restoredBy: restoredAt ? '大王' : null, restoredAt,
  });

  it('管理者: MERGE 行だけに釦・確かめてから戻す', async () => {
    productApi.getRecentProductChanges.mockResolvedValue({ data: [row(50, 'MERGE'), row(51, 'MANUAL')] });
    productApi.merges.mockResolvedValue({ data: [record(null)] });
    productApi.restoreMerge.mockResolvedValue({ data: { mergeId: 11, productId: 7, productName: 'ピカ腺', itemCount: 3 } });
    render(<PriceHistoryPanel />);
    const buttons = await screen.findAllByTestId('merge-restore-11');
    expect(buttons.length).toBeGreaterThan(0);
    expect(screen.getAllByText(ja('ui.productHistory.MERGE')).length).toBeGreaterThan(0);
    fireEvent.click(buttons[0]);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(ja('productMerge.restoreQ', { a: 'ピカ腺', b: 'ピカ線', m: '3' }))).toBeTruthy();
    expect(productApi.restoreMerge).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: ja('productMerge.restore') }));
    await waitFor(() => expect(productApi.restoreMerge).toHaveBeenCalledWith(11));
    expect(toast.success).toHaveBeenCalledWith(ja('productMerge.restoreDone', { n: 'ピカ腺' }));
  });

  it('戻した後は「元に戻し済み」・操作員には釦を出さない（記録も読まない）', async () => {
    productApi.getRecentProductChanges.mockResolvedValue({ data: [row(50, 'MERGE')] });
    productApi.merges.mockResolvedValue({ data: [record('2026-11-16T11:00:00')] });
    const r = render(<PriceHistoryPanel />);
    expect((await screen.findAllByText(ja('productMerge.restored'))).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('merge-restore-11')).toBeNull();
    r.unmount();

    useAuthStore.setState({ role: 'OPERATOR' });
    productApi.merges.mockClear();
    render(<PriceHistoryPanel />);
    await screen.findAllByText(ja('ui.productHistory.MERGE'));
    expect(productApi.merges).not.toHaveBeenCalled();
    expect(screen.queryByTestId('merge-restore-11')).toBeNull();
  });
});

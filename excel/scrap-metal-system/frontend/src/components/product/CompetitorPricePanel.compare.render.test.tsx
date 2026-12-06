// @vitest-environment jsdom
//
// 相場比較の改版（大王 2026-12-03 草稿 v1「照草稿做」）を画面で固定する。
//  ① 比較しない社（設定オフ）は列に出ない・切替は管理者だけ
//  ② 新栄の下限表示でも差を出す（下限札つき）
//  ③ 「新栄通商に合わせる」は入力欄に入れるだけ（保存しない）→ Enter で保存・理由は「…追随」
//  ④ ±30% は黄色で止める（保存しない）

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import type { CompetitorPriceDTO } from '../../api/competitorPrices';

const getLatestAllMock = vi.fn();
const listSettingsMock = vi.fn();
const setEnabledMock = vi.fn();
const updateMock = vi.fn();
let role = 'ADMIN';

vi.mock('../../api/competitorPrices', () => ({
  competitorPriceApi: {
    getLatestAll: (...a: unknown[]) => getLatestAllMock(...a),
    fetchAll: () => Promise.resolve({ data: {} }),
  },
  competitorSettingApi: {
    list: (...a: unknown[]) => listSettingsMock(...a),
    setEnabled: (...a: unknown[]) => setEnabledMock(...a),
  },
}));
vi.mock('../../api/products', () => ({ productApi: { update: (...a: unknown[]) => updateMock(...a) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../stores/useProductStore', () => {
  const state = {
    products: [{ id: 7, name: '銅ジエーター', category: '銅' }],
    categories: [{ id: 1, name: '銅', displayOrder: 1 }],
    fetchProducts: vi.fn(), fetchCategories: vi.fn(),
  };
  return { useProductStore: Object.assign((sel: (s: unknown) => unknown) => sel(state), { getState: () => state }) };
});
vi.mock('../../stores/useAuthStore', () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ operatorName: 'テスト太郎', role }),
}));

import CompetitorPricePanel from './CompetitorPricePanel';
import { useLayoutStore } from '../../stores/useLayoutStore';

const shinei: CompetitorPriceDTO = {
  id: 1, competitorCode: 'SHINEI', competitorName: '新栄通商', productName: 'ラジエーター',
  mappedProductName: '銅ジエーター', price: 900, previousPrice: null, priceChange: null,
  priceDate: new Date().toISOString().slice(0, 10), ourPrice: 870, priceDiff: null, ourProductId: 7,
  prefecture: '神奈川県', taxBasis: 'INCLUSIVE', priceForm: 'LOWER_BOUND',
  sourceUpdatedAt: new Date().toISOString().slice(0, 10), normalizedPrice: 900,
  comparable: false, failedGates: ['PRICE_FORM'],
};

const settings = [
  { code: 'SHINEI', name: '新栄通商', enabled: true, sortOrder: 1, updatedAt: null, updatedBy: null },
  { code: 'SUNBEAM', name: 'サンビーム', enabled: false, sortOrder: 2, updatedAt: null, updatedBy: null },
];

beforeEach(() => {
  role = 'ADMIN';
  useLayoutStore.setState({ locale: 'ja-JP' });
  getLatestAllMock.mockResolvedValue({ data: [shinei] });
  listSettingsMock.mockResolvedValue({ data: settings });
  updateMock.mockResolvedValue({ data: {} });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const table = async () => {
  await screen.findAllByText('銅ジエーター');
  return screen.getByRole('table');
};

describe('相場比較: 比較する競合だけ・一張表で改価', () => {
  it('比較しない社は列に出ない／新栄の下限でも差を出す（+¥30・下限札）', async () => {
    render(<CompetitorPricePanel />);
    const tbl = await table();
    const head = within(tbl).getAllByRole('columnheader').map((h) => h.textContent ?? '');
    expect(head.some((h) => h.includes('新栄通商'))).toBe(true);
    expect(head.some((h) => h.includes('サンビーム'))).toBe(false);
    expect(within(tbl).getByText('下限')).toBeTruthy();
    expect(within(tbl).getByText(/\+¥30/)).toBeTruthy();
  });

  it('切替は管理者だけ（操作員は押せない）', async () => {
    role = 'OPERATOR';
    render(<CompetitorPricePanel />);
    await table();
    expect((screen.getByTestId('competitor-toggle-SUNBEAM') as HTMLButtonElement).disabled).toBe(true);
  });

  it('管理者が切り替えると PUT を送る', async () => {
    setEnabledMock.mockResolvedValue({ data: { ...settings[1], enabled: true } });
    render(<CompetitorPricePanel />);
    await table();
    fireEvent.click(screen.getByTestId('competitor-toggle-SUNBEAM'));
    await waitFor(() => expect(setEnabledMock).toHaveBeenCalledWith('SUNBEAM', true));
  });

  it('「新栄通商に合わせる」は入れるだけ、Enter で保存（理由は追随）', async () => {
    render(<CompetitorPricePanel />);
    const tbl = await table();
    fireEvent.click(within(tbl).getByRole('button', { name: '新栄通商に合わせる' }));
    const input = within(tbl).getByLabelText('銅ジエーター の自社価格') as HTMLInputElement;
    expect(input.value).toBe('900');
    expect(updateMock).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    const [id, body] = updateMock.mock.calls[0];
    expect(id).toBe(7);
    expect(body).toMatchObject({ unitPrice: 900, changeSource: 'COMPETITOR', changeReason: '新栄通商 ラジエーター ¥900 追随' });
  });

  it('自分で打った値（相手と違う）は「追随」と書かない', async () => {
    render(<CompetitorPricePanel />);
    const tbl = await table();
    const input = within(tbl).getByLabelText('銅ジエーター の自社価格');
    fireEvent.change(input, { target: { value: '880' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][1]).toMatchObject({ unitPrice: 880, changeReason: '新栄通商 ラジエーター ¥900 を見て改価' });
  });

  it('±30% を超える値は黄色で止め、確かめてから保存する', async () => {
    render(<CompetitorPricePanel />);
    const tbl = await table();
    const input = within(tbl).getByLabelText('銅ジエーター の自社価格');
    fireEvent.change(input, { target: { value: '1500' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const dialog = await within(tbl).findByRole('alertdialog');
    expect(updateMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'この値で保存' }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][1]).toMatchObject({ unitPrice: 1500 });
  });

  it('税抜で出す社は税込に直した値に合わせる（Codex #1914 指摘）', async () => {
    const sunbeam: CompetitorPriceDTO = {
      ...shinei, id: 2, competitorCode: 'SUNBEAM', competitorName: 'サンビーム', productName: '銅ラジ',
      price: 800, taxBasis: 'EXCLUSIVE', normalizedPrice: 880, priceForm: 'EXACT', comparable: true, failedGates: [],
    };
    getLatestAllMock.mockResolvedValue({ data: [sunbeam] });
    listSettingsMock.mockResolvedValue({ data: settings.map((x) => ({ ...x, enabled: x.code === 'SUNBEAM' })) });
    render(<CompetitorPricePanel />);
    const tbl = await table();
    fireEvent.click(within(tbl).getByRole('button', { name: 'サンビームに合わせる' }));
    const input = within(tbl).getByLabelText('銅ジエーター の自社価格') as HTMLInputElement;
    expect(input.value).toBe('880');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][1]).toMatchObject({ unitPrice: 880, changeReason: 'サンビーム 銅ラジ ¥880 追随' });
  });

  it('黄色の確認を出した後に打ち直したら、確かめていない値を保存しない（Codex #1914 指摘）', async () => {
    render(<CompetitorPricePanel />);
    const tbl = await table();
    const input = within(tbl).getByLabelText('銅ジエーター の自社価格');
    fireEvent.change(input, { target: { value: '1500' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(tbl).findByRole('alertdialog');
    fireEvent.change(input, { target: { value: '9000' } });
    expect(within(tbl).queryByRole('alertdialog')).toBeNull();
    expect(updateMock).not.toHaveBeenCalled();
  });
});

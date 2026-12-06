// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { searchPaged, getById, auditLogs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const slip: Slip = {
  id: 991, slipNo: 10991, transactionDate: '2026-09-06T10:00:00+09:00', customerName: '単位確認', plateNo: '1234',
  region: '', operatorName: '担当', remarks: '', printedAt: null, ledgerConfirmedAt: null,
  totalNetWeight: 13, totalAmount: 9100, taxAmount: 827, slipType: 'PURCHASE', status: 'SAVED',
  items: [
    { id: 1, lineNo: 1, productName: '銅', grossWeight: 10, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
      weightDeduction: 0, netWeight: 10, unitPrice: 1000, amount: 10000, unit: 'kg' },
    { id: 2, lineNo: 2, productName: 'タイヤ', grossWeight: 3, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
      weightDeduction: 0, netWeight: 3, unitPrice: -300, amount: -900, unit: '本' },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
});
afterEach(cleanup);

async function openDetail(value: Slip) {
  searchPaged.mockResolvedValue({ data: { list: [value], total: 1, totalPages: 1, page: 1, size: 20 } });
  getById.mockResolvedValue({ data: value });
  render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
  const detail = await screen.findAllByTitle('詳細');
  await act(async () => fireEvent.click(detail[0]));
  return screen.findByRole('dialog', { name: '伝票詳細 No.10991' });
}

describe('saved history quantity units', () => {
  it('uses the saved unit in the list and detail, and never adds kg and 本 into the legacy scalar total', async () => {
    const dialog = await openDetail(slip);
    expect(screen.getByTitle('銅 10.0kg、タイヤ 3本')).toBeTruthy();
    const table = within(dialog).getByRole('table', { name: '伝票明細' });
    const tyreRow = within(table).getByText('タイヤ').closest('tr')!;
    expect(within(tyreRow).getByRole('cell', { name: '3 本' })).toBeTruthy();
    expect(within(tyreRow).getByRole('cell', { name: '¥-300/本' })).toBeTruthy();
    expect(within(dialog).getByRole('columnheader', { name: '正味数量' })).toBeTruthy();
    const total = within(dialog).getByText('数量合計').parentElement!;
    expect(total.textContent).toContain('10.0 kg');
    expect(total.textContent).toContain('3 本');
    expect(total.textContent).not.toContain('13');
    expect(within(dialog).queryByText('13 kg')).toBeNull();
    expect(within(dialog).getAllByText('¥9,100').length).toBeGreaterThan(0);
    expect(slip.totalNetWeight).toBe(13);
  });

  // 🔴 このテストは元「タイヤ名でも kg にする」を釘付けにしていた。守りたかったのは
  //    <b>現在のマスタを引かない</b>こと（品目の単位が後から変わっても過去の伝票は動かさない）。
  //    それは今も守っている —— 引いているのは品名の字面だけで、マスタは一度も見ない。
  //    kg か本かの向きは大王裁定 2026-09-18 で入れ替わった（本番実測: `unit='本'` で
  //    タイヤを含まない行は 0 件、NULL のタイヤ 43 行は同じ品名が本側にも居る＝付け忘れ）。
  it('shows tyres as 本 for missing/null snapshots, still without inferring a master unit', async () => {
    const legacy = { ...slip, totalNetWeight: 6, items: slip.items!.map((item, index) => ({
      ...item, productName: `タイヤ旧${index + 1}`, netWeight: 3, unit: index === 0 ? null : undefined,
    })) };
    const dialog = await openDetail(legacy);
    expect(screen.getByTitle('タイヤ旧1 3本、タイヤ旧2 3本')).toBeTruthy();
    expect(within(dialog).getAllByRole('cell', { name: '3 本' })).toHaveLength(2);
    // 全部が本になったので、見出しは「合計重量」ではなく「数量合計」へ切り替わる
    expect(within(dialog).getByText('数量合計').parentElement?.textContent).toContain('6 本');
    expect(within(dialog).queryByText('合計重量')).toBeNull();
  });

  it('uses kg for missing/null snapshots on everything that is not a tyre', async () => {
    const legacy = { ...slip, totalNetWeight: 6, items: slip.items!.map((item, index) => ({
      ...item, productName: `鉄くず旧${index + 1}`, netWeight: 3, unit: index === 0 ? null : undefined,
    })) };
    const dialog = await openDetail(legacy);
    expect(screen.getByTitle('鉄くず旧1 3.0kg、鉄くず旧2 3.0kg')).toBeTruthy();
    expect(within(dialog).getAllByRole('cell', { name: '3.0 kg' })).toHaveLength(2);
    expect(within(dialog).getByText('合計重量').parentElement?.textContent).toContain('6.0 kg');
  });

  it('gives each mobile item its full name and associated quantity, unit price and signed amount without losing saved units', async () => {
    const longName = '大型トラック用タイヤ・ホイール付き（処分費用を含む）';
    const value = { ...slip, items: slip.items!.map((item, index) => index === 1 ? { ...item, productName: longName } : item) };
    const dialog = await openDetail(value);
    // CSS selects the mobile list below 640 px. Here we verify its actual semantic content;
    // real viewport visibility and width are verified in the browser, not simulated by jsdom.
    const list = within(dialog).getByRole('list', { name: '伝票明細' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[1]).getByRole('heading', { name: longName }).textContent).toBe(longName);
    const values = Object.fromEntries(within(rows[1]).getAllByRole('term').map(term => [
      term.textContent, term.nextElementSibling?.textContent,
    ]));
    expect(values).toEqual({ 正味数量: '3 本', 単価: '¥-300/本', 金額: '¥-900' });
    expect(within(rows[0]).getAllByRole('definition').map(field => field.textContent)).toContain('10.0 kg');
    const table = within(dialog).getByRole('table', { name: '伝票明細' });
    expect(within(table).getByText(longName)).toBeTruthy();
    expect(within(table).getByRole('cell', { name: '¥-900' })).toBeTruthy();
    expect(within(dialog).getByText('数量合計').parentElement?.textContent).toContain('3 本');
  });
});

// @vitest-environment jsdom
//
// 取引履歴の「Excel のようにセルを囲んで、すぐ合計」（大王 2026-10-20・D 草稿 Gm3NjgEjL433n7CnSt6NrD）。
// 画面で守るのは: 点一下は今までどおり詳細／Shift・Ctrl＋点は詳細を開かずに囲む／Esc は囲みを先に解き勾選は残す／
// 勾選を押しても囲みは解けない／小札は三問の裁定どおり（作廃は除外・仕入と売りは分けて書く）。
// 左ボタンで拖す囲みは jsdom に座標が無いので、elementFromPoint を「行 = y・列 = x」の表に差し替えて押す。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const auditLogs = vi.hoisted(() => vi.fn());
const getDetail = vi.hoisted(() => vi.fn());
const getTransactions = vi.hoisted(() => vi.fn());
const updateCustomer = vi.hoisted(() => vi.fn());
const reassignContext = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged: (...args: unknown[]) => searchPaged(...args),
    getById: (...args: unknown[]) => getById(...args),
    auditLogs: (...args: unknown[]) => auditLogs(...args),
    getCustomerReassignContext: (...args: unknown[]) => reassignContext(...args),
  },
}));

vi.mock('../api/customers', () => ({
  customerApi: {
    getDetail: (...args: unknown[]) => getDetail(...args),
    getTransactions: (...args: unknown[]) => getTransactions(...args),
    update: (...args: unknown[]) => updateCustomer(...args),
  },
}));

vi.mock('../api/invoices', () => ({
  invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) },
}));

vi.mock('../api/billingRules', () => ({
  billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) },
}));

vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));

vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) },
}));

vi.mock('../api/printTasks', () => ({
  printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) },
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import TransactionHistory from './TransactionHistory';
import { useLayoutStore } from '../stores/useLayoutStore';

const slip: Slip = {
  id: 91,
  slipNo: 10_091,
  customerId: 7,
  transactionDate: '2026-08-30T10:15:00+09:00',
  customerName: '丸和金属',
  plateNo: '1234',
  region: '千葉',
  operatorName: '現金担当 太郎',
  remarks: '',
  totalNetWeight: 10,
  totalAmount: 1_800,
  taxAmount: 164,
  slipType: 'PURCHASE',
  status: 'PRINTED',
  paymentType: 'CASH',
  paymentMethod: 'CASH',
  printedAt: null,
  ledgerConfirmedAt: null,
  items: [{
    id: 1,
    lineNo: 1,
    productName: '雑線',
    grossWeight: 10,
    emptyWeight: 0,
    dustRate: 0,
    dustDeduction: 0,
    weightDeduction: 0,
    netWeight: 10,
    unitPrice: 180,
    amount: 1_800,
  }],
};

const sale: Slip = { ...slip, id: 92, slipNo: 10_092, slipType: 'SALE', totalAmount: 50_000, plateNo: '5678' };
const voided: Slip = { ...slip, id: 93, slipNo: 10_093, status: 'VOID', totalAmount: 7_000, plateNo: '9999' };
const second: Slip = { ...slip, id: 94, slipNo: 10_094, totalAmount: 3_200, plateNo: '' };

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <TransactionHistory />
    </MemoryRouter>,
  );
}

function cell(slipId: number, col: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`td[data-hcell="${slipId}|${col}"]`);
  if (!el) throw new Error(`no cell ${slipId}|${col}`);
  return el;
}
/** 表（PC）の行の勾選。⚠️ 手機のカードの勾選が DOM で先に並ぶので、表の中から取る（取り違えると「勾選を押しても解けない」を守れない） */
const tableCheckbox = (i: number) => within(document.querySelector('tbody') as HTMLElement).getAllByLabelText('この伝票を選ぶ')[i];
const chip = () => screen.queryByTestId('history-cell-selection-sum');
const selected = () => Array.from(document.querySelectorAll('td[data-cell-selected="true"]')).map(td => td.getAttribute('data-hcell'));

beforeEach(() => {
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '現金担当 太郎' });
  useSlipSearchStore.getState().resetAll();
  // 毎回新しい配列（本物の API と同じ。同じ配列を返すと「取り直した」ことが画面から見えない）
  searchPaged.mockImplementation(async () => ({ data: { list: [slip, sale, voided, second], total: 4, totalPages: 1, page: 1, size: 20 } }));
  getById.mockResolvedValue({ data: slip });
  auditLogs.mockResolvedValue({ data: [] });
});

afterEach(cleanup);

describe('取引履歴のセル囲み', () => {
  it('Shift＋点で金額を囲む: 詳細は開かず、仕入と売りを分けて書き、作廃は除外と添える', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    fireEvent.click(cell(91, 'totalAmount'), { shiftKey: true });
    fireEvent.click(cell(94, 'totalAmount'), { shiftKey: true });

    expect(selected()).toEqual(['91|totalAmount', '92|totalAmount', '93|totalAmount', '94|totalAmount']);
    const c = chip() as HTMLElement;
    expect(c.textContent).toContain('選択 4 セル');
    expect(within(c).getByTestId('history-cell-sum-purchase').textContent).toBe('仕入 ¥5,000（2）');
    expect(within(c).getByTestId('history-cell-sum-sale').textContent).toMatch(/^売\S* ¥50,000（1）$/);
    expect(c.textContent).toContain('作廃 1 件は除外');
    expect(c.textContent).not.toContain('平均');
    expect(screen.queryByRole('dialog', { name: /伝票詳細/ })).toBeNull();
    expect(getById).not.toHaveBeenCalled();
  });

  it('Ctrl＋点で 1 セルずつ足す・外す。片方だけなら 合計・平均・個数', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    fireEvent.click(cell(91, 'totalAmount'), { ctrlKey: true });
    fireEvent.click(cell(94, 'totalAmount'), { metaKey: true });
    expect(chip()?.textContent).toContain('合計 ¥5,000');
    expect(chip()?.textContent).toContain('平均 ¥2,500');
    expect(chip()?.textContent).toContain('個数 2');

    fireEvent.click(cell(91, 'totalAmount'), { ctrlKey: true });
    expect(selected()).toEqual(['94|totalAmount']);
    fireEvent.click(cell(94, 'totalAmount'), { ctrlKey: true });
    expect(chip()).toBeNull();
    expect(getById).not.toHaveBeenCalled();
  });

  async function drag91to93() {
    const rows = [91, 92, 93, 94];
    const original = document.elementFromPoint;
    // x=10 → 車番・x=20 → 金額、y=行の番号×10
    document.elementFromPoint = ((x: number, y: number) =>
      cell(rows[Math.round(y / 10)], x < 15 ? 'plateNo' : 'totalAmount')) as typeof document.elementFromPoint;
    try {
      fireEvent.pointerDown(cell(91, 'totalAmount'), { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 20, clientY: 0 });
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: 20 });
      await new Promise(r => setTimeout(r, 80));
      fireEvent.pointerUp(window, { pointerId: 1, clientX: 20, clientY: 20 });
      fireEvent.click(cell(93, 'totalAmount'));
    } finally {
      document.elementFromPoint = original;
    }
  }

  it('左ボタンのまま別のセルへ拖す＝囲み。離した後の click は吞まれて詳細は開かない', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    await drag91to93();
    expect(selected()).toEqual(['91|totalAmount', '92|totalAmount', '93|totalAmount']);
    expect(within(chip() as HTMLElement).getByTestId('history-cell-sum-purchase').textContent).toBe('仕入 ¥1,800（1）');
    expect(chip()?.textContent).toContain('作廃 1 件は除外');
    expect(screen.queryByRole('dialog', { name: /伝票詳細/ })).toBeNull();
    expect(getById).not.toHaveBeenCalled();
  });

  it('🔴 拖している途中で別の窓へ切り替えた → 塗った枠は消え、その後の Shift＋点もちゃんと塗られる（Codex 審査 #1013）', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    const rows = [91, 92, 93, 94];
    const original = document.elementFromPoint;
    document.elementFromPoint = ((x: number, y: number) =>
      cell(rows[Math.round(y / 10)], x < 15 ? 'plateNo' : 'totalAmount')) as typeof document.elementFromPoint;
    try {
      fireEvent.pointerDown(cell(91, 'totalAmount'), { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 20, clientY: 0 });
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: 20 });
      await new Promise(r => setTimeout(r, 80));
      expect(selected()).toEqual(['91|totalAmount', '92|totalAmount', '93|totalAmount']);
      fireEvent.blur(window);
    } finally {
      document.elementFromPoint = original;
    }
    expect(selected()).toEqual([]);
    expect(chip()).toBeNull();
    await new Promise(r => setTimeout(r, 80));     // 止めた直後の click 1 回は吞まれる（離した後と同じ）。窓へ戻るまでにはそれ以上かかる
    fireEvent.click(cell(92, 'totalAmount'), { shiftKey: true });
    fireEvent.click(cell(93, 'totalAmount'), { shiftKey: true });
    expect(selected()).toEqual(['92|totalAmount', '93|totalAmount']);
    expect(chip()).not.toBeNull();
  });

  it('一覧を取り直した後も拖して囲める・取り直しで囲みは解ける', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    fireEvent.click(cell(91, 'totalAmount'), { shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: '更新' }));
    await waitFor(() => expect(searchPaged).toHaveBeenCalledTimes(2));
    await waitFor(() => cell(91, 'totalAmount'));
    await waitFor(() => expect(chip()).toBeNull());
    await drag91to93();
    expect(selected()).toEqual(['91|totalAmount', '92|totalAmount', '93|totalAmount']);
  });

  it('文字の列は個数だけ（空の車番は数えない）', async () => {
    renderPage();
    await waitFor(() => cell(91, 'plateNo'));
    fireEvent.click(cell(91, 'plateNo'), { shiftKey: true });
    fireEvent.click(cell(94, 'plateNo'), { shiftKey: true });
    const c = chip() as HTMLElement;
    expect(c.textContent).toContain('個数 2');
    expect(c.textContent).toContain('作廃 1 件は除外');
    expect(c.textContent).not.toContain('合計');
  });

  it('Esc はまず囲みだけを解き、勾選は残す。2 回目で勾選を解く', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    fireEvent.click(tableCheckbox(0));
    fireEvent.click(cell(91, 'totalAmount'), { shiftKey: true });
    // 勾選を押しても囲みは解けない
    fireEvent.click(tableCheckbox(1));
    expect(chip()).not.toBeNull();
    expect(screen.getByText('2 件選択中')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(chip()).toBeNull();
    expect(selected()).toEqual([]);
    expect(screen.getByText('2 件選択中')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('2 件選択中')).toBeNull();
  });

  it('普通に押せば今までどおり詳細が開き、囲みは解ける', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    fireEvent.click(cell(91, 'totalAmount'), { shiftKey: true });
    expect(chip()).not.toBeNull();
    fireEvent.click(cell(91, 'plateNo'));
    expect(chip()).toBeNull();
    expect(await screen.findByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
  });

  it('表の外を押せば解ける・囲めない列（操作）には印が無い', async () => {
    renderPage();
    await waitFor(() => cell(91, 'totalAmount'));
    expect(document.querySelector('td[data-hcell="91|actions"]')).toBeNull();
    fireEvent.click(cell(91, 'totalAmount'), { shiftKey: true });
    fireEvent.mouseDown(document.body);
    expect(chip()).toBeNull();
  });
});

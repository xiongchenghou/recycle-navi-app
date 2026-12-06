// @vitest-environment jsdom
//
// 現金日結の「月／四半期／年」まとめの画面（D 草稿 81QaHsgRBDSgEtiSK6jo2v）。数字の判断は utils/cashPeriodSummary.test.ts。
// ここは「返ってきた数字をそのまま並べるか」「骨架→一度で画く」「読めなければ再読み込みの口」「期間の移動」。

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchasePeriodSummary } from '../../api/statistics';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CashPeriodView, { type PeriodLoader } from './CashPeriodView';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

function octoberToDate(): PurchasePeriodSummary {
  const buckets = Array.from({ length: 31 }, (_, i) => {
    const d = i + 1;
    const start = `2026-10-${String(d).padStart(2, '0')}`;
    return d <= 25
      ? { start, slipCount: d === 25 ? 3 : 1, amount: d === 25 ? 90000 : 10000, cashAmount: d === 25 ? 60000 : 10000, future: false }
      : { start, slipCount: 0, amount: 0, cashAmount: 0, future: true };
  });
  return {
    unit: 'MONTH', from: '2026-10-01', to: '2026-10-25', periodEnd: '2026-10-31',
    totalAmount: 330000, slipCount: 27, avgAmountPerSlip: 12222, kgWeight: 4200.5,
    payments: [
      { method: 'CASH', slipCount: 24, amount: 300000 }, { method: 'MONTHLY', slipCount: 2, amount: 20000 },
      { method: 'TRANSFER', slipCount: 1, amount: 10000 }, { method: 'PAY_LATER', slipCount: 0, amount: 0 },
    ],
    customerCount: 12, newCustomerCount: 4, existingCustomerCount: 8,
    comparison: { from: '2026-09-01', to: '2026-09-25', totalAmount: 300000, slipCount: 25, avgAmountPerSlip: 12000 },
    buckets,
    topProducts: [
      { name: '銅線', amount: 200000, kgWeight: 300 },
      { name: 'タイヤ', amount: 5000, kgWeight: 0, otherQuantity: 4, otherUnit: '本' },
    ],
    otherProducts: { amount: 125000, kgWeight: 3900.5, count: 3 },
    productCount: 5, productsTotal: 330000,
    topCustomers: [
      { customerId: 1, name: '見本 太郎', slipCount: 5, amount: 150000, newCustomer: false },
      { customerId: null, name: null, slipCount: 1, amount: 8000, newCustomer: true },
    ],
  };
}

function setup(load: PeriodLoader, over: { anchor?: string; today?: string } = {}) {
  const onAnchor = vi.fn();
  const view = render(
    <CashPeriodView unit="MONTH" anchor={over.anchor ?? '2026-10-25'} today={over.today ?? '2026-10-25'}
      switcher={<span data-testid="sw" />} onAnchor={onAnchor} load={load} />,
  );
  return { onAnchor, ...view };
}
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();

describe('CashPeriodView', () => {
  it('骨架のあと一度で画く: 大数字・4 つの支払・前月同期比・KPI', async () => {
    let resolve!: (s: PurchasePeriodSummary) => void;
    const load = vi.fn<PeriodLoader>(() => new Promise(r => { resolve = r; }));
    setup(load);
    expect(load).toHaveBeenCalledWith('MONTH', '2026-10-25');
    expect(screen.getByTestId('cash-period-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('cash-period-body')).toBeNull();
    resolve(octoberToDate());
    await screen.findByTestId('cash-period-body');
    expect(text('cash-period-total')).toBe('¥330,000');
    expect(text('cash-period-pay-CASH')).toContain('¥300,000');
    expect(text('cash-period-pay-MONTHLY')).toContain('¥20,000');
    expect(text('cash-period-pay-TRANSFER')).toContain('¥10,000');
    expect(text('cash-period-pay-PAY_LATER')).toContain('¥0');
    expect(text('cash-period-delta')).toBe('先月の同じ期間（9/1〜9/25）より ¥30,000 多い（+10.0%）');
    expect(text('cash-period-kpi-slips')).toContain('27');
    expect(text('cash-period-kpi-customers')).toContain('新規 4 ・ 既存 8');
    expect(text('cash-period-kpi-avg')).toContain('¥12,222');
    expect(text('cash-period-asof')).toBe('10/1〜10/25（本日）時点');
    expect(text('cash-period-label')).toBe('2026年10月');
  });

  it('日別の帳: 31 行・今日の印・これからの日は「—」・統計の行は合計', async () => {
    setup(() => Promise.resolve(octoberToDate()));
    await screen.findByTestId('cash-period-body');
    const rows = screen.getAllByTestId('cash-period-row');
    expect(rows).toHaveLength(31);
    expect(rows[24].getAttribute('data-today')).toBe('true');
    expect(rows[24].textContent).toContain('¥90,000');
    expect(rows[25].getAttribute('data-future')).toBe('true');
    expect(within(rows[25]).getAllByText('—')).toHaveLength(3);
    expect(Array.from(screen.getByTestId('cash-period-ledger-total').children, c => c.textContent)).toEqual(['統計（25 日間）', '27', '¥330,000', '¥300,000']);
    expect(screen.getAllByTestId('cash-period-bar')).toHaveLength(31);
  });

  it('品目は上位＋その他（N 品目）・kg 以外の単位も出す・お客様は名前なしと新規の札', async () => {
    setup(() => Promise.resolve(octoberToDate()));
    await screen.findByTestId('cash-period-body');
    const products = screen.getAllByTestId('cash-period-product').map(r => r.textContent ?? '');
    expect(products).toHaveLength(3);
    expect(products[0]).toContain('銅線');
    expect(products[1]).toContain('4 本');
    expect(products[2]).toContain('その他（3 品目）');
    const customers = screen.getAllByTestId('cash-period-customer');
    expect(customers[1].textContent).toContain('（名前なし）');
    expect(within(customers[1]).getByTestId('cash-period-new-tag')).toBeTruthy();
    expect(within(customers[0]).queryByTestId('cash-period-new-tag')).toBeNull();
  });

  it('読めなければ赤い行と再読み込み。押すと骨架からやり直す', async () => {
    const load = vi.fn<PeriodLoader>().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(octoberToDate());
    setup(load);
    fireEvent.click(await screen.findByTestId('cash-period-retry'));
    await screen.findByTestId('cash-period-body');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('今月は「›」が押せない・前の月は押せる。押すと前／次の期間の初日', async () => {
    const { onAnchor, rerender } = setup(() => Promise.resolve(octoberToDate()));
    await screen.findByTestId('cash-period-body');
    expect((screen.getByTestId('cash-period-next') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('cash-period-prev'));
    expect(onAnchor).toHaveBeenLastCalledWith('2026-09-01');
    rerender(<CashPeriodView unit="MONTH" anchor="2026-09-01" today="2026-10-25" switcher={null} onAnchor={onAnchor}
      load={() => Promise.resolve({ ...octoberToDate(), from: '2026-09-01', to: '2026-09-30', periodEnd: '2026-09-30' })} />);
    expect((screen.getByTestId('cash-period-next') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('cash-period-next'));
    expect(onAnchor).toHaveBeenLastCalledWith('2026-10-01');
    await screen.findByText('9/1〜9/30・締まった期間');
  });

  it('前の期間が 0 円なら比べない', async () => {
    const s = octoberToDate();
    setup(() => Promise.resolve({ ...s, comparison: { ...s.comparison, totalAmount: 0 } }));
    await screen.findByTestId('cash-period-body');
    expect(text('cash-period-delta')).toBe('先月の同じ期間（9/1〜9/25）は買取なし・比べられません');
  });

  it('未印刷は合計に入れず、大数字の下の決まった行に「含まない」と出す。押すと一覧（番号は取引履歴へ）', async () => {
    const s = {
      ...octoberToDate(), unprintedSlipCount: 3, unprintedAmount: 268000,
      unprintedSlips: [
        { id: 11, slipNo: 102001, date: '2026-10-03', amount: 254630, plateNo: '1234', paymentMethod: 'CASH' },
        { id: 12, slipNo: 102002, date: '2026-10-20', amount: 13370, plateNo: null, paymentMethod: 'MONTHLY' },
      ],
    };
    render(<MemoryRouter><CashPeriodView unit="MONTH" anchor="2026-10-25" today="2026-10-25" switcher={null}
      onAnchor={vi.fn()} load={() => Promise.resolve(s)} /></MemoryRouter>);
    await screen.findByTestId('cash-period-body');
    expect(text('cash-period-total')).toBe('¥330,000');
    const slot = screen.getByTestId('cash-period-unprinted-slot');
    expect(slot.parentElement).toBe(screen.getByTestId('cash-period-hero'));
    expect(text('cash-period-unprinted')).toBe('未印刷 3 枚 ¥268,000 は含まない›');
    fireEvent.click(screen.getByTestId('cash-period-unprinted'));
    const rows = screen.getAllByTestId('cash-period-unprinted-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('10/3');
    expect(rows[0].textContent).toContain('¥254,630');
    expect(rows[0].textContent).toContain('1234');
    expect(within(rows[0]).getByRole('link').getAttribute('href')).toBe('/history?q=102001');
    expect(rows[1].textContent).toContain('—');
    expect(rows[1].textContent).toContain('月結');
    expect(text('cash-period-unprinted-more')).toBe('古い順に 2 枚を表示（全 3 枚）');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('cash-period-unprinted-list')).toBeNull();
  });

  it('未印刷が 0 枚（古いサーバーで項目が無いときも）は何も出さないが、行の場所は取っておく', async () => {
    setup(() => Promise.resolve(octoberToDate()));
    await screen.findByTestId('cash-period-body');
    expect(screen.getByTestId('cash-period-unprinted-slot').className).toContain('min-h-[28px]');
    expect(screen.queryByTestId('cash-period-unprinted')).toBeNull();
  });
});

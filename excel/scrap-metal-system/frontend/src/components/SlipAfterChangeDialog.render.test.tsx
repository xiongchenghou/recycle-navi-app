// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SlipAfterChangeDialog from './SlipAfterChangeDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

const getPreview = vi.hoisted(() => vi.fn());
const changePayment = vi.hoisted(() => vi.fn());
const changeType = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({
  slipApi: {
    getAfterChangePreview: (...a: unknown[]) => getPreview(...a),
    changePaymentMethod: (...a: unknown[]) => changePayment(...a),
    changeSlipTypeAfter: (...a: unknown[]) => changeType(...a),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const base = {
  slipId: 7, slipNo: 100200, version: 4, slipType: 'PURCHASE', paymentMethod: 'MONTHLY', status: 'PRINTED',
  transactionDate: '2026-11-08', totalAmount: 30000, taxAmount: 2727, split: false, printed: true,
  saleConfirmed: false, ledgerDate: null, dayClosed: true, ledgerDayClosed: false, payableStatus: 'UNPAID',
  paymentBlock: null, receivableBlock: null, otherTypeTotal: 33000, otherTypeTax: 3000,
};

const open = (mode: 'payment' | 'type', onDone = vi.fn()) =>
  render(<MemoryRouter><SlipAfterChangeDialog slipId={7} mode={mode} onClose={vi.fn()} onDone={onDone} /></MemoryRouter>);

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  getPreview.mockReset().mockResolvedValue({ data: base });
  changePayment.mockReset().mockResolvedValue({ data: { changed: true } });
  changeType.mockReset().mockResolvedValue({ data: { changed: true } });
});
afterEach(cleanup);

describe('事後の訂正の窓（裁定 266）', () => {
  it('開いた時点はいまの方法が選ばれていて、直す釦は押せない', async () => {
    open('payment');
    await screen.findByTestId('after-change-same');
    expect((screen.getByTestId('after-change-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('after-change-keep-date').textContent).toContain('2026-11-08');
  });

  it('現金を選ぶと「直すと」が出て、版数つきで直す', async () => {
    const onDone = vi.fn();
    open('payment', onDone);
    fireEvent.click(await screen.findByTestId('after-change-method-CASH'));
    expect(screen.getByTestId('after-change-effect-ledger').textContent).toContain('2026-11-08');
    fireEvent.click(screen.getByTestId('after-change-submit'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(changePayment).toHaveBeenCalledWith(7, 'CASH', 4);
  });

  it('🔴 選び直しても「直すと」の枠の高さは固定（裁定 111）', async () => {
    open('payment');
    const box = await screen.findByTestId('after-change-effects');
    const cls = box.className;
    fireEvent.click(screen.getByTestId('after-change-method-CASH'));
    expect(screen.getByTestId('after-change-effects').className).toBe(cls);
    expect(cls).toMatch(/\bh-\[168px\]/);
  });

  it('本当の支払があれば後端の文言で止め、直す釦は押せない', async () => {
    getPreview.mockResolvedValue({ data: { ...base, paymentBlock: '買掛金に支払の記録があります（No.1）' } });
    open('payment');
    expect((await screen.findByTestId('after-change-blocked')).textContent).toContain('買掛金に支払の記録があります');
    expect((screen.getByTestId('after-change-submit') as HTMLButtonElement).disabled).toBe(true);
  });

  it('区分: 仕入→販売は逆の区分で直し、直した後の額を見せる', async () => {
    const onDone = vi.fn();
    open('type', onDone);
    expect((await screen.findByTestId('after-change-type-boxes')).textContent).toContain('¥33,000');
    fireEvent.click(screen.getByTestId('after-change-submit'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(changeType).toHaveBeenCalledWith(7, 'SALE', 4);
  });

  it('区分: 分割伝票は止める', async () => {
    getPreview.mockResolvedValue({ data: { ...base, split: true } });
    open('type');
    await screen.findByTestId('after-change-blocked');
    expect((screen.getByTestId('after-change-submit') as HTMLButtonElement).disabled).toBe(true);
  });
});

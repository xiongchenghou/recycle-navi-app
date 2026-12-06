// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SlipCustomerReassignDialog from './SlipCustomerReassignDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

const getContext = vi.hoisted(() => vi.fn());
const reassign = vi.hoisted(() => vi.fn());
const createCustomer = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({
  slipApi: {
    getCustomerReassignContext: (...a: unknown[]) => getContext(...a),
    reassignCustomer: (...a: unknown[]) => reassign(...a),
  },
}));
vi.mock('../api/customers', () => ({
  customerApi: {
    search: vi.fn().mockResolvedValue({ data: { data: [], totalCount: 0 } }),
    create: (...a: unknown[]) => createCustomer(...a),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const base = {
  slipId: 11, slipNo: 101325, version: 3, customerId: 1, customerName: '架空 a', plateNo: '6000',
  visitorName: '架空 山田', visitorHasDocument: true,
  sameNameCandidates: [{ id: 2, name: '架空 山田', plateNo: '5000', lastTransactionAt: '2026-09-23T10:00:00' }],
  blockedReason: null,
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  getContext.mockReset().mockResolvedValue({ data: base });
  reassign.mockReset().mockResolvedValue({ data: { slipId: 11, toCustomerId: 2 } });
  createCustomer.mockReset().mockResolvedValue({ data: { id: 9, name: '架空 山田' } });
});
afterEach(cleanup);

describe('お客様を付け替える画面', () => {
  it('🔴 系统は選ばない: 開いた時点では付け替えボタンが押せない', async () => {
    render(<SlipCustomerReassignDialog slipId={11} onClose={vi.fn()} onDone={vi.fn()} />);
    await screen.findByTestId('reassign-candidate');
    expect((screen.getByTestId('reassign-submit') as HTMLButtonElement).disabled).toBe(true);
  });

  it('同名の档案を選ぶと、その id と画面の版数で付け替える', async () => {
    const onDone = vi.fn();
    render(<SlipCustomerReassignDialog slipId={11} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(await screen.findByTestId('reassign-candidate'));
    fireEvent.click(screen.getByTestId('reassign-submit'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(reassign).toHaveBeenCalledWith(11, 2, 3);
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it('「新しいお客様として登録」は名前だけで作ってから付け替える（打ち間違いの車号を持ち込まない）', async () => {
    const onDone = vi.fn();
    render(<SlipCustomerReassignDialog slipId={11} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(await screen.findByTestId('reassign-create'));
    fireEvent.click(screen.getByTestId('reassign-submit'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(createCustomer).toHaveBeenCalledWith({ name: '架空 山田' });
    expect(reassign).toHaveBeenCalledWith(11, 9, 3);
  });

  it('新規作成の後で付け替えが失敗して押し直しても、档案は 1 つしか作らない', async () => {
    const onDone = vi.fn();
    reassign.mockRejectedValueOnce(new Error('version conflict'));
    render(<SlipCustomerReassignDialog slipId={11} onClose={vi.fn()} onDone={onDone} />);
    fireEvent.click(await screen.findByTestId('reassign-create'));
    fireEvent.click(screen.getByTestId('reassign-submit'));
    await waitFor(() => expect(reassign).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByTestId('reassign-submit') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('reassign-submit'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(createCustomer).toHaveBeenCalledTimes(1);
    expect(reassign).toHaveBeenLastCalledWith(11, 9, 3);
  });

  it('止める理由があれば後端の文言をそのまま出し、付け替えボタンを出さない', async () => {
    getContext.mockResolvedValue({ data: { ...base, blockedReason: 'この伝票の買掛金には支払いの消込があります。' } });
    render(<SlipCustomerReassignDialog slipId={11} onClose={vi.fn()} onDone={vi.fn()} />);
    expect((await screen.findByTestId('reassign-blocked')).textContent).toContain('支払いの消込');
    expect(screen.queryByTestId('reassign-submit')).toBeNull();
  });
});

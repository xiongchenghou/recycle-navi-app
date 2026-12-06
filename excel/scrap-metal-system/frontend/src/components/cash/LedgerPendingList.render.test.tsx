// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchGroup = vi.hoisted(() => vi.fn());
const confirmSlip = vi.hoisted(() => vi.fn());
const forSlip = vi.hoisted(() => vi.fn());
vi.mock('../../api/slipContinuation', async (orig) => ({
  ...(await orig<typeof import('../../api/slipContinuation')>()), fetchContinuationGroup: fetchGroup,
}));
vi.mock('../../api/offSlipCharges', () => ({ offSlipChargeApi: { forSlip } }));
vi.mock('../../api/cashManagement', () => ({ cashApi: { confirmSlip } }));
vi.mock('../../hooks/useOpenSlipForEdit', () => ({ useOpenSlipForEdit: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import { LedgerPendingList } from './LedgerPendingList';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { PendingSlipRow } from '../../utils/cashLedgerPending';

const pending = (patch: Partial<PendingSlipRow> = {}): PendingSlipRow => ({
  slipId: 11, slipNo: 1011, customerName: '試験金属', plateNo: '45', totalAmount: 40000,
  printedAt: '2026-11-01T10:00:00', elapsedHours: 48, paymentMethod: 'CASH', transactionDate: '2026-11-01', ...patch,
} as PendingSlipRow);
const member = (id: number, totalAmount: number, status = 'PRINTED') => ({ id, slipNo: 1000 + id, seq: id - 10, itemCount: 7, totalAmount, status });
const gomi = { chargeTypeId: 1, name: 'ゴミ代', unitKind: 'PIECE', unitLabel: '個', quantity: 1, unitPrice: 1000, amount: 1000 };
const open = async (row: PendingSlipRow) => {
  render(<MemoryRouter><LedgerPendingList rows={[row]} loading={false} error={false} /></MemoryRouter>);
  fireEvent.click(screen.getByTestId('pending-record'));
  return screen.findByTestId('ledger-actual-payment');
};

/** 🔴 裁定 73: 日をまたいだ未記入でも、続き伝票の印紙代は束の合計で判定し、束ごと 1 回で記入する（監査 11-05） */
describe('LedgerPendingList「記入」は続き伝票を束で扱う', () => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    confirmSlip.mockReset();
    confirmSlip.mockResolvedValue({ data: {} });
    forSlip.mockReset();
    forSlip.mockResolvedValue({ data: [] });
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('4 万＋4 万: 束の 8 万で判定して ¥79,800 を 1 回だけ見せる（1 枚の ¥40,000 ではない）', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 80000, slips: [member(11, 40000), member(12, 40000)] });
    expect((await open(pending())).textContent).toBe('¥79,800');
  });

  it('記入は束の全部へ 1 回ずつ（どの 1 枚を押しても）', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 120000, slips: [member(11, 60000), member(12, 60000)] });
    expect((await open(pending({ slipId: 12, slipNo: 1012, totalAmount: 60000 }))).textContent).toBe('¥119,800');
    fireEvent.click(within(screen.getByTestId('ledger-footer')).getAllByRole('button')[1]);
    await vi.waitFor(() => expect(confirmSlip).toHaveBeenCalledTimes(2));
    expect(confirmSlip.mock.calls.map(c => c[0])).toEqual([11, 12]);
  });

  it('束でない伝票は今まで通り 1 枚で判定', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 40000, slips: [member(11, 40000)] });
    expect((await open(pending())).textContent).toBe('¥40,000');
  });

  it('1 枚目が記入済みの束: 残りの枚だけを記入する（2 回記入しない）', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 80000, slips: [member(11, 40000, 'LEDGER_CONFIRMED'), member(12, 40000)] });
    expect((await open(pending({ slipId: 12, slipNo: 1012 }))).textContent).toBe('¥40,000');
    fireEvent.click(within(screen.getByTestId('ledger-footer')).getAllByRole('button')[1]);
    await vi.waitFor(() => expect(confirmSlip).toHaveBeenCalledTimes(1));
    expect(confirmSlip).toHaveBeenCalledWith(12);
  });

  it('🔴 2 枚目を押しても別収費用は 1 枚目から読む（4 万＋4 万・ゴミ ¥1,000 → ¥78,800）', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 80000, slips: [member(11, 40000), member(12, 40000)] });
    forSlip.mockImplementation((id: number) => Promise.resolve({ data: id === 11 ? [gomi] : [] }));
    expect((await open(pending({ slipId: 12, slipNo: 1012 }))).textContent).toBe('¥78,800');
  });

  it('🔴 1 枚目が記入済みなら残りから印紙代を引かない（3 万＋3 万は ¥60,000・印紙は 1 枚目の行で済み）', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 100000,
      slips: [member(11, 40000, 'LEDGER_CONFIRMED'), member(12, 30000), member(13, 30000)] });
    expect((await open(pending({ slipId: 12, slipNo: 1012, totalAmount: 30000 }))).textContent).toBe('¥60,000');
  });

  it('🔴 続きが記入済みで 1 枚目が残るなら、束の合計で判定して 1 枚目から引く（2 万は ¥19,800）', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 60000,
      slips: [member(11, 20000), member(12, 40000, 'LEDGER_CONFIRMED')] });
    expect((await open(pending({ totalAmount: 20000 }))).textContent).toBe('¥19,800');
  });

  it('🔴 1 枚目が作廃で続きが 1 枚だけ残る: 後端は引かないので引いて見せない', async () => {
    fetchGroup.mockResolvedValue({ rootSlipId: 11, groupTotal: 60000, slips: [member(12, 60000)] });
    expect((await open(pending({ slipId: 12, slipNo: 1012, totalAmount: 60000 }))).textContent).toBe('¥60,000');
  });

  it('🔴 束を読むまで弹窗を開かない（開いた後で額を差し替えない・裁定 111）', async () => {
    let resolve!: (v: unknown) => void;
    fetchGroup.mockReturnValue(new Promise((r) => { resolve = r; }));
    const shown = open(pending());
    await new Promise((r) => { setTimeout(r, 50); }); // 別の読み込み（別枠の費用）が先に済むまで待つ
    expect(screen.queryByTestId('ledger-actual-payment')).toBeNull();
    resolve({ rootSlipId: 11, groupTotal: 80000, slips: [member(11, 40000), member(12, 40000)] });
    expect((await shown).textContent).toBe('¥79,800');
  });

  it('束が読めなくても記入は止めない（この 1 枚で案内）', async () => {
    fetchGroup.mockRejectedValue(new Error('down'));
    expect((await open(pending({ totalAmount: 60000 }))).textContent).toBe('¥59,800');
  });
});

// @vitest-environment jsdom
import { toast } from 'sonner';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ bySlipNo: vi.fn(), pay: vi.fn(), list: vi.fn(), summary: vi.fn() }));
vi.mock('../api/payLater', () => ({ payLaterApi: api }));
const fetchGroup = vi.hoisted(() => vi.fn());
const fetchSplit = vi.hoisted(() => vi.fn());
// 束の読み方（続き伝票＋拆単）も本物を通す。後端の 2 つの窓だけ差し替える
vi.mock('../api/client', () => ({ default: { get: (url: string) => (url.endsWith('/split-bundle') ? fetchSplit() : fetchGroup()).then((data: unknown) => ({ data })) } }));

import PayLaterPayDialog from './PayLaterPayDialog';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { PayLaterRow } from '../api/payLater';

function row(patch: Partial<PayLaterRow> = {}): PayLaterRow {
  return {
    payableId: 1, slipId: 215, slipNo: 100215, customerName: '株式会社サクラ金属', slipType: 'PURCHASE',
    slipDate: '2026-09-26', dueDate: '2026-09-27', amount: 153800, status: 'UNPAID', slipStatus: 'PRINTED',
    paidAt: null, paidBy: null, ...patch,
  };
}

/** 後日払い ― 支払（草稿 ④）: 渡す現金を大きく・支払済みは押させない・未印刷も押させない */
describe('PayLaterPayDialog', () => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    fetchGroup.mockResolvedValue({ rootSlipId: 215, groupTotal: 153800, slips: [{ id: 215, slipNo: 100215, seq: 1, itemCount: 3, totalAmount: 153800, status: 'PRINTED' }] });
    fetchSplit.mockResolvedValue('');
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('5 万円以上: 合計 − 印紙代を「お渡しする現金」に出し、支払うで伝票 1 枚を払う', async () => {
    api.pay.mockResolvedValue({ data: row({ status: 'PAID', paidAt: '2026-09-27T10:00:00', paidBy: '四本松' }) });
    const onPaid = vi.fn();
    render(<PayLaterPayDialog row={row()} onClose={() => {}} onPaid={onPaid} />);
    expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥153,600');
    fireEvent.click(screen.getByTestId('pay-later-pay'));
    await waitFor(() => expect(api.pay).toHaveBeenCalledWith(215));
    expect(onPaid).toHaveBeenCalledTimes(1);
  });

  it('5 万円未満は差し引かない', async () => {
    render(<PayLaterPayDialog row={row({ amount: 41200 })} onClose={() => {}} />);
    expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥41,200');
  });

  it('支払済み: 「M/D 支払済・担当」を出し、ボタンは押せない', async () => {
    render(<PayLaterPayDialog row={row({ status: 'PAID', slipStatus: 'LEDGER_CONFIRMED', paidAt: '2026-09-26T14:05:00', paidBy: '四本松 誠' })} onClose={() => {}} />);
    expect((await screen.findByTestId('pay-later-paid')).textContent).toContain('9/26 14:05 支払済 ・ 担当 四本松 誠');
    expect((screen.getByTestId('pay-later-pay') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('pay-later-hand-over')).toBeNull();
  });

  it('未印刷は押させず、先に印刷するよう言う', async () => {
    render(<PayLaterPayDialog row={row({ slipStatus: 'SAVED' })} onClose={() => {}} />);
    expect((await screen.findByTestId('pay-later-blocked')).textContent).toContain('印刷');
    expect((screen.getByTestId('pay-later-pay') as HTMLButtonElement).disabled).toBe(true);
  });

  it('伝票No. から開くと引いてから出す', async () => {
    api.bySlipNo.mockResolvedValue({ data: row() });
    render(<PayLaterPayDialog slipNo={100215} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('pay-later-hand-over')).toBeTruthy());
    expect(api.bySlipNo).toHaveBeenCalledWith(100215);
  });

  describe('🔴 裁定 73: 続き伝票の印紙代は束の合計で判定し、引くのは 1 枚目だけ', () => {
    const bundle = (a: number, b: number) => ({ rootSlipId: 215, groupTotal: a + b, slips: [
      { id: 215, slipNo: 100215, seq: 1, itemCount: 7, totalAmount: a, status: 'PRINTED' },
      { id: 216, slipNo: 100216, seq: 2, itemCount: 2, totalAmount: b, status: 'PRINTED' },
    ] });

    it('4 万＋4 万の 1 枚目: 1 枚では 5 万未満でも ¥200 引く', async () => {
      fetchGroup.mockResolvedValue(bundle(40000, 40000));
      render(<PayLaterPayDialog row={row({ amount: 40000 })} onClose={() => {}} />);
      expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥39,800');
      expect(screen.getByTestId('revenue-stamp-notice')).toBeTruthy();
      expect(screen.getByTestId('pay-later-dialog').textContent).toContain('束の合計 ¥80,000');
    });

    it('6 万＋6 万の 2 枚目: 1 枚で 5 万以上でも引かない（2 回引かない）。1 枚目で引くと言う', async () => {
      fetchGroup.mockResolvedValue(bundle(60000, 60000));
      render(<PayLaterPayDialog row={row({ slipId: 216, slipNo: 100216, amount: 60000 })} onClose={() => {}} />);
      expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥60,000');
      expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
      expect(screen.getByTestId('pay-later-stamp-on-head').textContent).toContain('100215');
    });

    it('🔴 1 枚目が作廃で続きが 1 枚だけ残った束: 6 万でも引かない（後端が引かない額を画面で言わない）', async () => {
      fetchGroup.mockResolvedValue({ rootSlipId: 215, groupTotal: 60000, slips: [
        { id: 216, slipNo: 100216, seq: 2, itemCount: 1, totalAmount: 60000, status: 'PRINTED' },
      ] });
      render(<PayLaterPayDialog row={row({ slipId: 216, slipNo: 100216, amount: 60000 })} onClose={() => {}} />);
      expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥60,000');
      expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
      expect(screen.queryByTestId('pay-later-stamp-on-head')).toBeNull();
    });

    it('🔴 印刷前の続きは束の合計に入れない（後端と同じ母数）: 4 万＋未印刷 4 万の 1 枚目は引かない', async () => {
      const group = bundle(40000, 40000);
      group.slips[1].status = 'SAVED';
      fetchGroup.mockResolvedValue(group);
      render(<PayLaterPayDialog row={row({ amount: 40000 })} onClose={() => {}} />);
      expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥40,000');
      expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    });

    describe('🔴 拆単の束（split_group_key）も後端と同じ口径', () => {
      const split = (amounts: number[], statuses: string[] = amounts.map(() => 'PRINTED')) => ({
        key: 'k', customerId: 1, slipType: 'PURCHASE', groupTotal: amounts.reduce((a, b) => a + b, 0), stampCarrierSlipId: 215,
        slips: amounts.map((totalAmount, i) => ({ id: 215 + i, slipNo: 100215 + i, seq: i + 1, totalAmount, status: statuses[i] })),
      });
      const self = (id: number, no: number, amount: number) => {
        fetchGroup.mockResolvedValue({ rootSlipId: id, groupTotal: amount, slips: [{ id, slipNo: no, seq: 1, itemCount: 1, totalAmount: amount, status: 'PRINTED' }] });
        return row({ slipId: id, slipNo: no, amount });
      };

      it('4 万＋4 万の頭: 束の合計で判定して ¥200 引く', async () => {
        fetchSplit.mockResolvedValue(split([40000, 40000]));
        render(<PayLaterPayDialog row={self(215, 100215, 40000)} onClose={() => {}} />);
        expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥39,800');
        expect(screen.getByTestId('revenue-stamp-notice')).toBeTruthy();
        expect(screen.getByTestId('pay-later-dialog').textContent).toContain('束の合計 ¥80,000');
      });

      it('4 万＋4 万の 2 枚目: 引かず、頭で引くと言う', async () => {
        fetchSplit.mockResolvedValue(split([40000, 40000]));
        render(<PayLaterPayDialog row={self(216, 100216, 40000)} onClose={() => {}} />);
        expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥40,000');
        expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
        expect(screen.getByTestId('pay-later-stamp-on-head').textContent).toContain('100215');
      });

      it('未印刷の枚は合計に入れない', async () => {
        fetchSplit.mockResolvedValue(split([40000, 40000], ['PRINTED', 'SAVED']));
        render(<PayLaterPayDialog row={self(215, 100215, 40000)} onClose={() => {}} />);
        expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥40,000');
      });

      it('拆単の束が読めなくても支払は止めない（この 1 枚で判定）', async () => {
        const warn = vi.spyOn(toast, 'warning');
        fetchSplit.mockRejectedValue(new Error('down'));
        render(<PayLaterPayDialog row={self(215, 100215, 60000)} onClose={() => {}} />);
        expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥59,800');
        // この 1 枚で判定したことを黙らない（自動の降級は画面で言う）
        expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: 'continuation-group-load-failed' }));
      });
    });

    it('束を読むまで額を出さず、支払も押せない', async () => {
      let resolve!: (v: unknown) => void;
      fetchGroup.mockReturnValue(new Promise((r) => { resolve = r; }));
      render(<PayLaterPayDialog row={row()} onClose={() => {}} />);
      expect(screen.queryByTestId('pay-later-hand-over')).toBeNull();
      expect((screen.getByTestId('pay-later-pay') as HTMLButtonElement).disabled).toBe(true);
      resolve(bundle(153800, 0));
      await screen.findByTestId('pay-later-hand-over');
      expect((screen.getByTestId('pay-later-pay') as HTMLButtonElement).disabled).toBe(false);
    });

    it('束が読めなくても支払は止めない（この 1 枚で判定）', async () => {
      fetchGroup.mockRejectedValue(new Error('down'));
      render(<PayLaterPayDialog row={row()} onClose={() => {}} />);
      expect((await screen.findByTestId('pay-later-hand-over')).textContent).toBe('¥153,600');
      expect((screen.getByTestId('pay-later-pay') as HTMLButtonElement).disabled).toBe(false);
    });
  });
});

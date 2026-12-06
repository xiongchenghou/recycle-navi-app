// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmSlip = vi.fn();
vi.mock('../api/cashManagement', () => ({ cashApi: { confirmSlip: (...a: unknown[]) => confirmSlip(...a) } }));

import LedgerConfirmDialog from './LedgerConfirmDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 出納帳へ記入（BOARD #59・表示だけ）: 客へ渡す現金（合計 − ¥200）をいちばん大きく出す。
 * 🔴 記帳は従来どおり伝票の合計で —— 印紙代を付随の行で記帳する形は大王 09-27 01:3x で撤回（明日当面で）。
 */
describe('LedgerConfirmDialog — 実際のお支払額（表示だけ）', () => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    confirmSlip.mockResolvedValue({ data: {} });
  });
  afterEach(() => { cleanup(); confirmSlip.mockReset(); });

  it('現金・5 万円以上: 合計 − ¥200 を大きく出し、記入は伝票だけを送る（付随の指示は送らない）', async () => {
    render(<LedgerConfirmDialog slipId={9} slipNo={100035} onClose={() => {}}
      totalAmount={54120} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" />);
    expect(screen.getByTestId('ledger-actual-payment').textContent).toBe('¥53,920');
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));
    await waitFor(() => expect(confirmSlip).toHaveBeenCalledTimes(1));
    expect(confirmSlip).toHaveBeenCalledWith(9);
  });

  it('現金・5 万円以上: 金額カードに 合計・印紙代 −¥200・実際のお支払額（現金）と算式を 1 回だけ出す。別の赤枠は出さない', () => {
    render(<LedgerConfirmDialog slipId={9} slipNo={100035} onClose={() => {}}
      totalAmount={54120} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" />);
    const card = screen.getByTestId('ledger-amount-card');
    expect(card.textContent).toContain('合計金額（税込）');
    expect(card.textContent).toContain('¥54,120');
    expect(card.textContent).toContain('印紙代');
    expect(card.textContent).toContain('− ¥200');
    expect(card.textContent).toContain('実際のお支払額（現金）');
    expect(screen.getByTestId('ledger-actual-payment').textContent).toBe('¥53,920');
    expect(document.querySelectorAll('[data-testid="ledger-formula"]').length).toBe(1);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
  });

  it('現金・5 万円未満でもお支払額を常に出す（印紙の行は無い）', () => {
    render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={49999} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" />);
    expect(screen.getByTestId('ledger-actual-payment').textContent).toBe('¥49,999');
    expect(screen.getByTestId('ledger-amount-card').textContent).not.toContain('印紙代');
    expect(screen.queryByTestId('ledger-formula')).toBeNull();
  });

  it('月結・振込: 「計上額」を出し、現金を払うふりをしない（実際のお支払額も算式も無い）', () => {
    render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={32780} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="MONTHLY" />);
    const card = screen.getByTestId('ledger-amount-card');
    expect(card.textContent).toContain('計上額');
    expect(card.textContent).toContain('¥32,780');
    expect(card.textContent).not.toContain('実際のお支払額');
    expect(screen.queryByTestId('ledger-actual-payment')).toBeNull();
  });

  it('警告は 1 文だけ: 現金なら現金日結の文、月結・振込なら手元現金の文（両方並べない）', () => {
    const { rerender } = render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={32780} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" />);
    expect(screen.getByTestId('ledger-effect').textContent).toBe('現金の買取は、記入額が現金日結の支払額に反映されます。');
    rerender(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={32780} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="TRANSFER" />);
    expect(screen.getByTestId('ledger-effect').textContent).toBe('月結・振込は手元現金の残高に影響しません。');
  });

  it('🔴 月結・振込の 5 万円以上でも印紙代を言わない（大王 10-31「只有现金才提」・後端の帳簿と同じ）', () => {
    const { rerender } = render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={68420} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="MONTHLY" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    expect(screen.getByTestId('ledger-amount-card').textContent).not.toContain('¥200');
    rerender(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={60000} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="TRANSFER" />);
    expect(screen.getByTestId('ledger-amount-card').textContent).not.toContain('¥200');
    // 反証: 現金の 6 万は金額カードに印紙代の行が出る
    rerender(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}}
      totalAmount={60000} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" />);
    expect(screen.getByTestId('ledger-amount-card').textContent).toContain('¥200');
  });

  it('ボタン: 主ボタンのほうが広く、手機では上下に（主ボタンが上）', () => {
    render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}} totalAmount={1000} paymentMethod="CASH" />);
    const footer = screen.getByTestId('ledger-footer');
    expect(footer.className).toMatch(/max-md:flex-col-reverse/);
    const [skip, ok] = Array.from(footer.querySelectorAll('button'));
    expect(skip.className).toMatch(/flex-1(?!\.)/);
    expect(ok.className).toMatch(/flex-\[1\.6\]/);
  });
});

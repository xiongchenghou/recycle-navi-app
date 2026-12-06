// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/cashManagement', () => ({ cashApi: { confirmSlip: vi.fn() } }));
import PrintResultDialog, { type PrintResultDialogProps } from './PrintResultDialog';
import LedgerConfirmDialog from './LedgerConfirmDialog';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { OffSlipChargeLine } from '../types';

/** 別収費用（裁定 138〔仮番〕・D 草稿 SRLjKLm638AWxJNFJjtcA9 ④）: 印刷確認・出納帳記入の弹窗 */
const garbage: OffSlipChargeLine = { chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity: 12.5, unitPrice: 20, defaultPrice: 20 };
const tires: OffSlipChargeLine = { chargeTypeId: 2, name: 'タイヤ', unitKind: 'PIECE', unitLabel: '本', quantity: 2, unitPrice: 350, defaultPrice: 300 };
const charges = [garbage, tires]; // 250 + 700 = 950

const labels = { retry: '再印刷', success: '印刷成功', skip: '印刷せずに閉じる' };
function printDialog(over: Partial<PrintResultDialogProps> = {}) {
  render(
    <PrintResultDialog ariaLabel="印刷結果の確認" title="印刷は成功しましたか？"
      slipType="PURCHASE" slipStatus="SAVED" slipNo={100478} paymentMethod="CASH" totalAmount={58284}
      labels={labels} onRetry={vi.fn()} onSuccess={vi.fn()} onSkip={vi.fn()} {...over} />,
  );
}
const ledger = (over: Record<string, unknown> = {}) => render(
  <LedgerConfirmDialog slipId={9} slipNo={100478} onClose={() => {}}
    totalAmount={58284} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" {...over} />,
);

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('印刷確認の弹窗', () => {
  it('現金: 渡す現金から 印紙代と別収 を引き、紫の行・算式・開いた時から赤枠・主釦の頭', () => {
    printDialog({ offSlipCharges: charges });
    expect(screen.getByTestId('print-result-amount').textContent).toBe('¥57,134');
    expect(screen.getByTestId('print-result-pay-label').textContent).toBe('お客様へお渡しする現金');
    expect(screen.getByTestId('print-result-formula').textContent).toBe('¥58,284 − ¥200 − 別収費用 ¥950 = ¥57,134');
    expect(screen.getByTestId('print-result-off-slip').textContent).toContain('ゴミ 12.5kg・タイヤ 2本');
    const box = screen.getByTestId('off-slip-reminder');
    expect(box.textContent).toContain('ゴミ代 ¥950 をレジから出して「別収」の袋へ入れてください');
    expect(box.textContent).toContain('日結が ¥950 合わなくなります');
    expect(screen.getByTestId('print-result-success').textContent).toBe('ゴミ代を袋へ入れた ― 印刷成功');
  });

  it('振込: 伝票は全額のまま・紫の行は「現金でいただく」・赤枠は受け取る方', () => {
    printDialog({ paymentMethod: 'TRANSFER', totalAmount: 30000, offSlipCharges: charges });
    expect(screen.getByTestId('print-result-amount').textContent).toBe('¥30,000');
    expect(screen.getByTestId('print-result-off-slip').textContent).toContain('別収費用（現金でいただく）');
    expect(screen.getByTestId('print-result-off-slip').textContent).toContain('¥950');
    expect(screen.getByTestId('off-slip-reminder').textContent).toContain('お客様から ゴミ代 ¥950（現金）を受け取り「別収」の袋へ');
    expect(screen.getByTestId('print-result-success').textContent).toBe('ゴミ代を受け取った ― 印刷成功');
  });

  it('引いて負になれば「お客様から ¥X いただく」（負号なし）', () => {
    printDialog({ totalAmount: 500, offSlipCharges: charges });
    expect(screen.getByTestId('print-result-pay-label').textContent).toBe('お客様から ¥450 いただく');
    expect(screen.getByTestId('print-result-amount').textContent).toBe('¥450');
  });

  it('別収費用が無い・販売・作廃 では今までと同じ（赤枠も頭も無い）', () => {
    for (const over of [{}, { offSlipCharges: [] }, { slipType: 'SALE', offSlipCharges: charges }, { slipStatus: 'VOID', offSlipCharges: charges }]) {
      printDialog(over);
      expect(screen.queryByTestId('off-slip-reminder')).toBeNull();
      expect(screen.getByTestId('print-result-success').textContent).toBe('印刷成功');
      cleanup();
    }
  });
});

describe('出納帳記入の弹窗', () => {
  it('現金: 記入しない紫の行・実際のお支払額は 合計 − 印紙代 − 別収・赤枠・主釦の頭', () => {
    ledger({ offSlipCharges: charges });
    expect(screen.getByTestId('ledger-off-slip').textContent).toContain('別収費用（記入しない）');
    expect(screen.getByTestId('ledger-off-slip').textContent).toContain('− ¥950');
    expect(screen.getByTestId('ledger-actual-payment').textContent).toBe('¥57,134');
    expect(screen.getByTestId('ledger-off-slip-formula').textContent).toBe('¥58,284 − 印紙代 ¥200 − 別収費用 ¥950');
    expect(screen.getByTestId('off-slip-reminder')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ゴミ代を袋へ入れた ― 出納帳へ記入' })).toBeTruthy();
  });

  it('振込: 計上額は全額・紫の行は現金でいただく・受け取る方の赤枠', () => {
    ledger({ paymentMethod: 'TRANSFER', offSlipCharges: charges });
    expect(screen.getByTestId('ledger-booked-amount').textContent).toBe('¥58,284');
    expect(screen.getByTestId('ledger-off-slip').textContent).toContain('別収費用（現金でいただく）');
    expect(screen.getByTestId('off-slip-reminder').dataset.collect).toBe('cash');
    expect(screen.getByRole('button', { name: 'ゴミ代を受け取った ― 出納帳へ記入' })).toBeTruthy();
  });

  it('別収費用が無ければ今までと同じ', () => {
    ledger();
    expect(screen.queryByTestId('ledger-off-slip')).toBeNull();
    expect(screen.queryByTestId('off-slip-reminder')).toBeNull();
    expect(screen.getByRole('button', { name: '出納帳へ記入' })).toBeTruthy();
  });
});

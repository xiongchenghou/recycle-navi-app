// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RevenueStampNotice from './RevenueStampNotice';
import LedgerConfirmDialog from './LedgerConfirmDialog';
import slipFormSrc from './SlipForm.tsx?raw';
import historySrc from '../pages/TransactionHistory.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../utils/testing/sourceGuards';

vi.mock('../api/cashManagement', () => ({ cashApi: { confirmSlip: vi.fn() } }));

/**
 * 印紙代 ¥200 の案内（Q-20260926-13・大王 09-26「三处都要明显提示，又不影响正常操作」）。
 * 出す・出さないの規則そのものは `slipNoteRow.test.ts` が持つ。ここは
 * ①3 つの形がそれぞれ金額と指示を描くこと ②置き場 5 か所（開単 3・履歴 2）に結線されていること、を守る。
 */
describe('RevenueStampNotice — 描画', () => {
  afterEach(cleanup);

  it.each(['printConfirm', 'ledger', 'totalLine'] as const)('%s: 仕入 ¥52,300 → ¥200 の指示が出る', (variant) => {
    render(<RevenueStampNotice variant={variant} totalAmount={52300} slipType="PURCHASE" slipStatus="SAVED" />);
    const box = screen.getByTestId('revenue-stamp-notice');
    expect(box.dataset.variant).toBe(variant);
    expect(box.textContent).toContain('¥200');
    // 記入画面の赤枠は見出しだけ —— 合計・実付はその下の「お客様へお渡しする現金」の欄が出す（BOARD #59）
    if (variant === 'ledger') return;
    expect(box.textContent).toContain('¥52,300');
  });

  it('印刷確認: 現金なら実際のお支払額（合計 − ¥200）を出す・月結なら出さない（BOARD #59・表示だけ）', () => {
    const { rerender } = render(<RevenueStampNotice totalAmount={54120} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="CASH" />);
    expect(screen.getByTestId('revenue-stamp-actual').textContent).toBe('¥53,920');
    // 🔴 月結・振込は 5 万以上でも何も出さない（大王 10-31「只有现金才提」）
    rerender(<RevenueStampNotice totalAmount={54120} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="MONTHLY" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    rerender(<RevenueStampNotice totalAmount={60000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="TRANSFER" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
  });

  it('🔴 印刷確認: 現金の仕入は 5 万円未満でも「お客様へお渡しする現金」を大きく出す（Q-20260927-09）', () => {
    const { rerender } = render(<RevenueStampNotice totalAmount={48600} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="CASH" />);
    let box = screen.getByTestId('revenue-stamp-notice');
    expect(screen.getByTestId('revenue-stamp-actual').textContent).toBe('¥48,600');
    expect(box.dataset.stamp).toBe('false');
    expect(box.textContent).not.toContain('⚠');
    expect(screen.getByTestId('revenue-stamp-actual').className).toContain('text-5xl');
    // 5 万以上は赤枠＋印紙代
    rerender(<RevenueStampNotice totalAmount={152000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="CASH" />);
    box = screen.getByTestId('revenue-stamp-notice');
    expect(screen.getByTestId('revenue-stamp-actual').textContent).toBe('¥151,800');
    expect(box.dataset.stamp).toBe('true');
    expect(box.textContent).toContain('⚠');
    // 月結の 5 万未満は何も出さない（その場で現金を渡さない）
    rerender(<RevenueStampNotice totalAmount={48600} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="MONTHLY" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
  });

  it('後日払い: 印刷確認・合計の下の一行では印紙代を言わない（払う日に支払画面が言う）', () => {
    const { container, rerender } = render(<RevenueStampNotice totalAmount={152000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="PAY_LATER" />);
    expect(container.innerHTML).toBe('');
    rerender(<RevenueStampNotice variant="totalLine" totalAmount={152000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="PAY_LATER" />);
    expect(container.innerHTML).toBe('');
  });

  it('販売・作廃・5万円未満では何も描かない', () => {
    const { container, rerender } = render(
      <RevenueStampNotice totalAmount={52300} slipType="SALE" slipStatus="SAVED" />);
    expect(container.innerHTML).toBe('');
    rerender(<RevenueStampNotice totalAmount={52300} slipType="PURCHASE" slipStatus="VOID" />);
    expect(container.innerHTML).toBe('');
    rerender(<RevenueStampNotice variant="totalLine" totalAmount={32000} slipType="PURCHASE" slipStatus="SAVED" />);
    expect(container.innerHTML).toBe('');
  });

  it('合計の下の一行: 現金は「合計 − 印紙代」（従の灰）・月結／振込は何も出さない・text-[10px] を使わない', () => {
    // 🔴 大条の格子は text-[10px] の文字色を灰へ上書きする（大王 09-27 実拍: 赤地に灰字で読めなかった）
    const { rerender } = render(<RevenueStampNotice variant="totalLine" totalAmount={152000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="CASH" />);
    const box = screen.getByTestId('revenue-stamp-notice');
    expect(box.textContent).toContain('¥152,000');
    expect(box.textContent).toContain('¥200');
    expect(box.textContent).not.toContain('⚠');
    expect(box.className).not.toContain('text-[10px]');
    expect(box.className).not.toContain('text-red');
    rerender(<RevenueStampNotice variant="totalLine" totalAmount={152000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="MONTHLY" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    rerender(<RevenueStampNotice variant="totalLine" totalAmount={60000} slipType="PURCHASE" slipStatus="SAVED" paymentMethod="TRANSFER" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
  });

  it('出納帳へ記入する画面: 現金は金額カードの印紙の行・月結／振込は出さない・材料が無ければ出ない', () => {
    const { rerender } = render(
      <LedgerConfirmDialog slipId={1} slipNo={100035} onClose={() => {}}
        totalAmount={52300} slipType="PURCHASE" slipStatus="PRINTED" />);
    expect(screen.getByTestId('ledger-amount-card').textContent).toContain('− ¥200');
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    // 🔴 月結・振込は記入画面でも印紙代を言わない（大王 10-31「只有现金才提」）
    rerender(<LedgerConfirmDialog slipId={1} slipNo={100035} onClose={() => {}}
      totalAmount={52300} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="MONTHLY" />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    expect(screen.getByTestId('ledger-amount-card').textContent).not.toContain('¥200');
    rerender(<LedgerConfirmDialog slipId={1} slipNo={100035} onClose={() => {}} />);
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    expect(screen.queryByTestId('ledger-amount-card')).toBeNull();
  });
});

describe('RevenueStampNotice — 置き場への結線', () => {
  // 1 か所でも外れると、そこから支払へ進んだ伝票が案内なしで通る
  const sources = [['SlipForm', slipFormSrc], ['TransactionHistory', historySrc]] as const;

  it.each(sources)('%s: 材料が読めている', (name, src) => {
    expect(sourceMaterialProblems(name, src)).toEqual([]);
  });

  it.each([
    ['SlipForm: 印刷確認', slipFormSrc, '<PrintResultDialog', 'slipType={tab?.slipType}'],
    ['SlipForm: 印刷確認に支払方法', slipFormSrc, '<PrintResultDialog', 'paymentMethod={tab?.paymentMethod}'],
    ['SlipForm: 合計の数字の下の一行', slipFormSrc, '<PayBreakdownLine breakdown', 'variant="totalLine"'],
    // 🔴 印紙代は続き伝票の束の合計で見る（大王 09-27 01:4x「按整组合计」）—— 1 枚の額を直に渡さない
    ['SlipForm: 出納帳へ記入', slipFormSrc, '<LedgerConfirmDialog', 'totalAmount={stampTotal}'],
    ['SlipForm: 印刷確認は束の合計', slipFormSrc, '<PrintResultDialog', 'totalAmount={stampTotal}'],
    ['SlipForm: 合計の下の一行は束の合計', slipFormSrc, '<PayBreakdownLine breakdown', 'totalAmount={stampTotal}'],
    ['SlipForm: 差し引きの一行も束の合計', slipFormSrc, 'payBreakdown({', 'basisTotal: stampTotal'],
    ['TransactionHistory: 印刷確認は束の合計', historySrc, '<PrintResultDialog', 'totalAmount={printStampTotal}'],
    ['SlipForm: 出納帳へ記入に支払方法', slipFormSrc, '<LedgerConfirmDialog', 'paymentMethod={tab?.paymentMethod}'],
    ['TransactionHistory: 出納帳へ記入に支払方法', historySrc, '<LedgerConfirmDialog', 'paymentMethod={ledgerConfirmTarget.slip.paymentMethod}'],
    ['TransactionHistory: 印刷確認に支払方法', historySrc, '<PrintResultDialog', 'paymentMethod={printConfirmSlip?.paymentMethod}'],
    ['TransactionHistory: 印刷確認', historySrc, '<PrintResultDialog', 'slipType={printConfirmSlip?.slipType}'],
    ['TransactionHistory: 出納帳へ記入', historySrc, '<LedgerConfirmDialog', 'totalAmount={ledgerConfirmTarget.group?.groupTotal ?? ledgerConfirmTarget.slip.totalAmount}'],
  ] as const)('%s', (_name, src, marker, expected) => {
    const around = sliceAround(codeOnly(src), marker, 0, 700);
    expect(around).toContain(marker);
    expect(around).toContain(expected);
  });

  it('TransactionHistory: 出納帳へ記入に標準の confirm() を使っていない（案内を置けないため）', () => {
    // 後日払いの分岐（支払画面へ回す）が先頭に入ったので窓を広げる
    const handler = sliceAround(codeOnly(historySrc), 'const handleConfirmToLedger', 0, 400);
    expect(handler).toContain('setLedgerConfirmTarget');
    expect(handler).not.toContain('confirm(');
  });
});

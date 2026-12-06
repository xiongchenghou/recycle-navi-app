// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { parseCounterDisplay } from '../../utils/counterTablet';
import { counterStampLine } from '../../utils/counterStampLine';

vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

const ITEMS = [{ productName: '上銅', netWeight: '100 kg', unitPrice: '¥1,262', amount: '¥126,200' }];
const STAMP = { stampDuty: '¥200', actualPayment: '¥126,000' };
const props = () => ({ items: ITEMS, total: '¥126,200', stampLine: STAMP, onConfirm: vi.fn(), onBack: vi.fn() });

describe('明細を隠さない確認と実際のお支払い', () => {
  it('確認後の礼は元の操作帯の中に置き、明細の上を覆わない', () => {
    render(<DetailsFace {...props()} awaitingPc />);
    const status = screen.getByRole('status');
    expect(screen.getByTestId('counter-actions').contains(status)).toBe(true);
    expect(status.textContent).toContain('確認済み');
    expect(status.textContent).toContain('ご協力ありがとうございました');
    // 元の中央カードへ戻すと赤。DOMに表が残るだけでは遮蔽を検出できない。
    for (let el: HTMLElement | null = status; el; el = el.parentElement) {
      expect(el.classList.contains('absolute')).toBe(false);
      expect(el.classList.contains('fixed')).toBe(false);
    }
    const table = screen.getByTestId('counter-details-table');
    expect(within(table).getByText('上銅')).toBeTruthy();
    expect(table.classList.contains('overflow-y-auto')).toBe(true);
  });

  it('確認後の操作帯を触っても再送・戻るを起こさない', () => {
    const p = props();
    render(<DetailsFace {...p} awaitingPc />);
    fireEvent.click(screen.getByRole('status'));
    expect(p.onConfirm).not.toHaveBeenCalled();
    expect(p.onBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('counter-details-back')).toBeNull();
  });

  it.each([false, true])('確認待ち=%s: 伝票合計を大きく出し、差し引き後の額は下の小字（裁定 152〔仮番〕）', awaitingPc => {
    render(<DetailsFace {...props()} awaitingPc={awaitingPc} />);
    const total = screen.getByTestId('counter-details-total');
    expect(total.textContent).toBe('¥126,200');
    // 压矮版（D 草稿 4shEoneN・大王 10-30）: 一番大きいのは合計 42px、渡す額は黒線の下で一段小さい 28px
    expect(total.style.fontSize).toBe('42px');
    expect(total.classList.contains('font-bold')).toBe(true);
    const pay = screen.getByTestId('counter-details-actual-payment');
    expect(pay.classList.contains('text-[28px]')).toBe(true);
    expect(pay.style.fontSize).not.toBe('42px');
    expect(pay.classList.contains('text-[42px]')).toBe(false);
    expect(pay.textContent).toBe('¥126,000');
    // 裁定 72 の一文は左下の小字（大王 10-29「留在左下一行小字」）
    const note = screen.getByTestId('counter-details-stamp');
    expect(note.contains(total)).toBe(false);
    expect(note.contains(pay)).toBe(false);
    expect(note.textContent).toBe('印紙代 ¥200 を差し引き、実際のお支払額は ¥126,000 です');
  });

  it('PCの支払額は受け取った値をそのまま表示し、iPadで再計算しない', () => {
    render(<DetailsFace {...props()} stampLine={{ stampDuty: '¥200', actualPayment: '¥125,987' }} />);
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toBe('¥125,987');
  });

  it.each([false, true])('確認待ち=%s: 合計区は高さ固定の収据 1 枚（裁定 111・印紙／明細の有無で釦を動かさない）', (awaitingPc) => {
    // 高さは柱の実寸から決まる（mock は 880×400 ＝ 低い段の 104・裁定 232〔仮番〕）
    render(<DetailsFace {...props()} awaitingPc={awaitingPc} />);
    const receipt = screen.getByTestId('counter-details-receipt');
    expect(receipt.style.height).toBe('104px');
    expect(receipt.contains(screen.getByTestId('counter-details-pay-label'))).toBe(true);
    expect(receipt.contains(screen.getByTestId('counter-details-actual-payment'))).toBe(true);
    cleanup();
    render(<DetailsFace {...props()} stampLine={undefined} items={[]} awaitingPc={awaitingPc} />);
    expect(screen.getByTestId('counter-details-receipt').style.height).toBe('104px');
  });

  it.each([
    ['ja-JP', '現金でお渡しする額', 'ご協力ありがとうございました', '伝票は係員がお持ちします。このままお待ちください'],
    ['zh-CN', '交给您的现金', '感谢您的确认', '请稍候，单据由店员交给您'],
    ['en-US', 'Cash you receive', 'Thank you for checking', 'Please wait here. Our staff will bring your slip.'],
  ] as const)('%sでも净付款と礼・中立の待機文が翻訳される', (locale, paymentLabel, thanks, waiting) => {
    useLayoutStore.setState({ locale });
    render(<DetailsFace {...props()} awaitingPc />);
    expect(screen.getByTestId('counter-details-receipt').textContent).toContain(paymentLabel);
    expect(within(screen.getByRole('status')).getByText(thanks)).toBeTruthy();
    expect(within(screen.getByRole('status')).getByText(waiting)).toBeTruthy();
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toContain('¥126,000');
  });

  it('金額を送り直すと旧净付款・旧合計・確認済みを残さない', () => {
    const p = props();
    const view = render(<DetailsFace {...p} awaitingPc revision="before" />);
    view.rerender(<DetailsFace {...p} awaitingPc={false} revision="after" total="¥80,000"
      stampLine={{ stampDuty: '¥200', actualPayment: '¥79,800' }} />);
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toBe('¥79,800');
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥80,000');
    expect(document.body.textContent).not.toContain('¥126,000');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-details-ok'));
    expect(p.onConfirm).toHaveBeenCalledTimes(1);
  });

  it.each(['SALE', 'PURCHASE'])('%sで扣款がなくなった新しい明細は旧净付款を消す', slipType => {
    const p = props();
    const view = render(<DetailsFace {...p} awaitingPc />);
    const stampLine = counterStampLine({ totalAmount: 49999, slipType, paymentMethod: 'CASH', slipStatus: 'SAVED' });
    const display = parseCounterDisplay(JSON.stringify({ total: '¥49,999', ...stampLine }));
    view.rerender(<DetailsFace {...p} total={display.total} stampLine={stampLine} awaitingPc={false} />);
    expect(screen.queryByTestId('counter-details-actual-payment')).toBeNull();
    expect(screen.queryByTestId('counter-details-stamp')).toBeNull();
    expect(document.body.textContent).not.toContain('¥126,000');
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥49,999');
  });

  it('販売は高額でもPCから印紙・净付款を送らず、iPadも出さない', () => {
    const stampLine = counterStampLine({ totalAmount: 126200, slipType: 'SALE', paymentMethod: 'CASH', slipStatus: 'SAVED' });
    expect(stampLine).toBeUndefined();
    render(<DetailsFace {...props()} stampLine={stampLine} />);
    expect(screen.queryByTestId('counter-details-actual-payment')).toBeNull();
    expect(screen.queryByTestId('counter-details-stamp')).toBeNull();
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥126,200');
    const amountBand = screen.getByTestId('counter-details-total').parentElement!;
    expect(amountBand.classList.contains('justify-between')).toBe(true);
    expect(amountBand.classList.contains('flex-col')).toBe(false);
  });

  it('明細が空なら、古い合計・净付款が渡っても支払済みの数字を出さない', () => {
    render(<DetailsFace {...props()} items={[]} />);
    expect(screen.queryByTestId('counter-details-actual-payment')).toBeNull();
    expect(screen.queryByTestId('counter-details-total')).toBeNull();
    expect(screen.queryByTestId('counter-details-stamp')).toBeNull();
  });
});

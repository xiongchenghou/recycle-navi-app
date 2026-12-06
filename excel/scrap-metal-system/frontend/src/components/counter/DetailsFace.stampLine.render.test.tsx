// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { parseCounterDisplay } from '../../utils/counterTablet';
import slipForm from '../SlipForm.tsx?raw';
import page from '../../pages/CounterTabletPage.tsx?raw';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

const noop = () => {};
const ITEMS = [{ productName: '上銅', netWeight: '100 kg', unitPrice: '¥1,262', amount: '¥126,200' }];

/** 🔴 大王 2026-09-27 朝（最優先）: 5 万円以上の現金の仕入は、客の明細に印紙代の一行を出す */
describe('明細のご確認: 印紙代の一行', () => {
  it('合計を大きく出し、印紙税の行・現金でお渡しする額・左下に裁定 72 の一文（裁定 152〔仮番〕・収据式）', () => {
    render(<DetailsFace items={ITEMS} total="¥126,200" onConfirm={noop} onBack={noop} paymentMethod="CASH"
      stampLine={{ stampDuty: '¥200', actualPayment: '¥126,000' }} />);
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥126,200');
    expect(screen.getByTestId('counter-details-receipt-stamp').textContent).toBe('印紙税−¥200');
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toBe('¥126,000');
    expect(screen.getByTestId('counter-details-stamp').textContent)
      .toBe('印紙代 ¥200 を差し引き、実際のお支払額は ¥126,000 です');
    expect(screen.getByTestId('counter-details-pay-label').textContent).toBe('税込額計');
  });

  it('PC が送らない伝票（5 万円未満・販売・月結など）には何も出ない', () => {
    render(<DetailsFace items={ITEMS} total="¥49,999" onConfirm={noop} onBack={noop} />);
    expect(screen.queryByTestId('counter-details-stamp')).toBeNull();
  });

  it('iPad の白名単が 2 つの鍵を通す（落とすと PC が送っても出ない）', () => {
    const d = parseCounterDisplay(JSON.stringify({ total: '¥126,200', stampDuty: '¥200', actualPayment: '¥126,000' }));
    expect(d.stampDuty).toBe('¥200');
    expect(d.actualPayment).toBe('¥126,000');
  });

  it('接線: PC の明細送信が counterStampLine を積み、iPad の頁が DetailsFace へ渡す', () => {
    const push = slipForm.slice(slipForm.indexOf('const pushCounterDetails = useCallback'));
    expect(push.slice(0, push.indexOf('}, [counterSession'))).toContain('counterDetailsSnapshot(tab, continuation, products)');
    expect(push.slice(0, push.indexOf('}, [counterSession'))).toContain('...details,');
    expect(page).toContain('const detailsStampLine = display.stampDuty && display.actualPayment');
    expect(page).toContain('stampLine={detailsStampLine}');
  });
});

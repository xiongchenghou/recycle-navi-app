// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CounterDrinkNotice } from '../../utils/counterDrinkPerk';
import { initialPriceNotifySwitch } from '../../utils/counterPriceNotify';
import { DetailsFace } from './CounterFaces';

/** 「お受け取り」画面（大王 2026-12-21・裁定 232／264 の改め）。判断は utils/counterReceiveView.test.ts、ここは画面のつなぎ */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}|${Object.values(p).join('|')}` : k), lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 655 }] }));
vi.mock('../../utils/counterUxLog', async o => ({ ...(await o<object>()), trackCounterUx: vi.fn() }));
afterEach(cleanup);

const CASH: CounterDrinkNotice = { pay: 'CASH', cue: 'p17_drink_cash', textKey: 'counterTablet.details.drinkCash' };
const price = () => ({ kind: 'card' as const, phoneMasked: '090-****-1234', sw: initialPriceNotifySwitch(null), covered: false, onToggle: vi.fn(), onShown: vi.fn() });
const base = {
  items: [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '52000' }] as never, total: '¥52,000',
  summary: { slipType: 'PURCHASE', weightTotal: '12.4 kg', taxAmount: '¥4,727' } as never,
  paymentMethod: 'CASH', closingPay: 'CASH' as const, onConfirm: vi.fn(), onBack: vi.fn(),
};
const on = { ...base, awaitingPc: true, receive: { firstVisit: false } };
const q = (id: string) => screen.queryByTestId(id);
const g = (id: string) => screen.getByTestId(id);

describe('お受け取り画面', () => {
  it('🔴 確定前は出ない。確定すると見出しの下に重なり、表は同じ DOM のまま下に残る', () => {
    const v = render(<DetailsFace {...base} awaitingPc={false} receive={null} />);
    expect(q('counter-receive')).toBeNull();
    const table = g('counter-details-table');
    v.rerender(<DetailsFace {...on} />);
    expect(g('counter-receive').className).toContain('absolute');
    expect(g('counter-details-table')).toBe(table);
    expect(table.closest('[inert]')).not.toBeNull();
    expect(g('counter-details-confirmed').textContent).toContain('counterTablet.details.confirmed');
    expect(q('counter-details-ok')).toBeNull();
  });

  it('拆単など receive を渡さない便・販売は今までの帯のまま', () => {
    const v = render(<DetailsFace {...on} receive={null} />);
    expect(q('counter-receive')).toBeNull();
    expect(g('counter-details-closing-line')).toBeTruthy();
    v.rerender(<DetailsFace {...on} summary={{ slipType: 'SALE' } as never} />);
    expect(q('counter-receive')).toBeNull();
  });

  it('🔴 印紙代を引いた後の額が大きく出て、下に差し引きの一文が付く', () => {
    render(<DetailsFace {...on} stampLine={{ stampDuty: '¥200', actualPayment: '¥51,800' }} />);
    expect(g('counter-receive-amount').textContent).toBe('¥51,800');
    expect(g('counter-receive-note').textContent).toContain('¥200');
  });

  it('差し引きが無い便は一文を出さない', () => {
    render(<DetailsFace {...on} />);
    expect(g('counter-receive-amount').textContent).toBe('¥52,000');
    expect(q('counter-receive-note')).toBeNull();
  });

  it('🔴 印刷が出たら 2 段目が済みになり、秒読みが出る', () => {
    const v = render(<DetailsFace {...on} />);
    const state = () => [...g('counter-receive-steps').querySelectorAll('li')].map(li => li.dataset.state);
    expect(state()).toEqual(['done', 'now', 'todo']);
    v.rerender(<DetailsFace {...on} autoCloseSeconds={24} />);
    expect(state()).toEqual(['done', 'done', 'now']);
    expect(g('counter-receive-message').textContent).toContain('counterTablet.details.closesIn|24');
    expect(q('counter-details-closes-in-pill')).toBeNull();
  });

  it('🔴 特典の頁の「明細を見る」で下を見ている間は表が見え、戻る釦は特典の側の 1 つだけ。閉じたらお受け取りへ戻る', () => {
    const v = render(<DetailsFace {...on} receive={{ firstVisit: false, detailsHeld: true }} />);
    expect(q('counter-receive')).toBeNull();
    expect(g('counter-details-table').closest('[inert]')).toBeNull();
    expect(g('counter-receive-back').className).toContain('invisible');
    v.rerender(<DetailsFace {...on} receive={{ firstVisit: false, detailsHeld: false }} />);
    expect(g('counter-receive')).toBeTruthy();
  });

  it('🔴 「明細を見る」で外れて表が見え、戻る釦で戻れる。金額を弾ませるのは最初だけ', () => {
    render(<DetailsFace {...on} autoCloseSeconds={24} />);
    expect(g('counter-receive-amount').dataset.pop).toBe('yes');
    fireEvent.click(g('counter-receive-see-details'));
    expect(q('counter-receive')).toBeNull();
    expect(g('counter-details-table').closest('[inert]')).toBeNull();
    expect(g('counter-details-closing-line').textContent).toContain('closesIn|24');
    fireEvent.click(g('counter-receive-back'));
    expect(g('counter-receive')).toBeTruthy();
    expect(g('counter-receive-amount').dataset.pop).toBeUndefined();
    expect(q('counter-receive-back')).toBeNull();
  });

  it('🔴 PC が送り直して確定がやり直しになったら表と「確定する」に戻り、次の確定はまた最初から', () => {
    const v = render(<DetailsFace {...on} />);
    fireEvent.click(g('counter-receive-see-details'));
    v.rerender(<DetailsFace {...base} awaitingPc={false} receive={null} />);
    expect(q('counter-receive')).toBeNull();
    expect(g('counter-details-ok')).toBeTruthy();
    v.rerender(<DetailsFace {...on} />);
    expect(g('counter-receive-amount').dataset.pop).toBe('yes');
  });

  it('🔴 飲み物の止め絵は画面に 1 つだけ（大枠がそこへ縮む）', () => {
    render(<DetailsFace {...on} drinkNotice={CASH} />);
    expect(screen.getAllByTestId('counter-details-drink-still')).toHaveLength(1);
    expect(g('counter-receive').contains(g('counter-details-drink-still'))).toBe(true);
    fireEvent.click(g('counter-receive-see-details'));
    expect(q('counter-details-drink-still')).toBeNull();
  });

  it('🔴 価格のお知らせは右の席に 1 つだけ。飲み物は下の一行に残る。押せば切り替わる', () => {
    const p = price();
    render(<DetailsFace {...on} drinkNotice={CASH} priceNotify={p} />);
    const cards = screen.getAllByTestId('counter-price-notify-card');
    expect(cards).toHaveLength(1);
    expect(g('counter-receive').contains(cards[0])).toBe(true);
    expect(g('counter-receive-foot').dataset.foot).toBe('drink');
    fireEvent.click(within(cards[0]).getByRole('switch'));
    expect(p.onToggle).toHaveBeenCalledTimes(1);
  });

  it('口コミの QR も右の席に 1 つだけで、「明細を見る」の間は表をふさがない', () => {
    render(<DetailsFace {...on} reviewUrl="https://example.test/r" onReviewShown={vi.fn()} />);
    expect(screen.getAllByTestId('counter-review-card')).toHaveLength(1);
    expect(g('counter-receive').contains(g('counter-review-card'))).toBe(true);
    fireEvent.click(g('counter-receive-see-details'));
    expect(q('counter-review-card')).toBeNull();
  });

  it('初めての客だけ「次回からは」。分からない便は言わない', () => {
    const v = render(<DetailsFace {...on} receive={{ firstVisit: true }} />);
    expect(g('counter-receive-foot').dataset.foot).toBe('nextFaster');
    v.rerender(<DetailsFace {...on} receive={{ firstVisit: null }} />);
    expect(q('counter-receive-foot')).toBeNull();
  });
});

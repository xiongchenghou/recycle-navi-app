// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';
import { COUNTER_DRINK_BAND_HEIGHT } from './CounterDrinkBand';
import type { CounterDrinkNotice } from '../../utils/counterDrinkPerk';

/** 飲み物のご案内（D 草稿 PT5S3ZeR4ecoE2WtxxG9Fn 方案 A・大王 2026-10-25）: 確定後、下の帯だけをその場で差し替える */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
afterEach(cleanup);

const ITEMS = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];
const CASH: CounterDrinkNotice = { pay: 'CASH', cue: 'p17_drink_cash', textKey: 'counterTablet.details.drinkCash' };
const SLIP: CounterDrinkNotice = { pay: 'SLIP', cue: 'p17_drink_slip', textKey: 'counterTablet.details.drinkSlip' };
const props = { items: ITEMS as never, total: '¥18,600', onConfirm: vi.fn(), onBack: vi.fn() };

describe('確定後の飲み物の帯', () => {
  it('🔴 確定 → 下の帯の中で差し替わる・表と合計は同じ DOM のまま残る', () => {
    const view = render(<DetailsFace {...props} awaitingPc={false} drinkNotice={null} />);
    const table = screen.getByTestId('counter-details-table');
    const actions = screen.getByTestId('counter-actions');
    view.rerender(<DetailsFace {...props} awaitingPc drinkNotice={CASH} />);
    const band = screen.getByTestId('counter-details-drink');
    expect(actions.contains(band)).toBe(true);
    // 表・帯の器を作り直さない（作り直すと入場の動きが掛かり直して表が動く）
    expect(screen.getByTestId('counter-details-table')).toBe(table);
    expect(screen.getByTestId('counter-actions')).toBe(actions);
    expect(band.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    // 確認前の釦と緑の礼の帯は出さない
    expect(screen.queryByTestId('counter-details-ok')).toBeNull();
    expect(screen.queryByText('counterTablet.details.awaitingSlip')).toBeNull();
  });

  it('🔴 飲み物の帯のときは秒読みを右下へ浮かせる（帯の外・帯の中身は増えない・裁定 253〔仮番〕）', () => {
    const view = render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} />);
    const band = screen.getByTestId('counter-details-drink');
    const html = band.innerHTML;
    expect(screen.queryByTestId('counter-details-closes-in-pill')).toBeNull();
    view.rerender(<DetailsFace {...props} awaitingPc drinkNotice={CASH} autoCloseSeconds={12} />);
    const pill = screen.getByTestId('counter-details-closes-in-pill');
    expect(pill.className).toContain('absolute');
    expect(pill.className).toContain('pointer-events-none');
    expect(screen.getByTestId('counter-details-drink')).toBe(band);
    expect(band.innerHTML).toBe(html);
    expect(band.contains(pill)).toBe(false);
  });

  it('🔴 帯の高さは確定前の釦の帯と同じ（釦 64px＋合図の行 48px）', () => {
    render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} />);
    expect(screen.getByTestId('counter-details-drink').style.height).toBe(COUNTER_DRINK_BAND_HEIGHT);
    expect(COUNTER_DRINK_BAND_HEIGHT).toBe('calc(var(--counter-primary-h, 72px) + 48px)');
  });

  it('現金は「伝票と代金」・左は 1 本を手に取った止め絵（流さない）・右上に小さな確認済み', () => {
    render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} />);
    const band = screen.getByTestId('counter-details-drink');
    expect(band.dataset.drinkPay).toBe('CASH');
    expect(screen.getByTestId('counter-details-drink-text').textContent).toBe('counterTablet.details.drinkCash');
    const still = screen.getByTestId('counter-details-drink-still') as HTMLImageElement;
    expect(still.tagName).toBe('IMG');
    expect(still.getAttribute('src')).toBe('/counter-drink-freeze.jpg');
    expect(band.querySelector('video')).toBeNull();
    expect(band.contains(screen.getByTestId('counter-details-confirmed'))).toBe(true);
  });

  it('振込などは「伝票」だけの文', () => {
    render(<DetailsFace {...props} awaitingPc drinkNotice={SLIP} />);
    expect(screen.getByTestId('counter-details-drink').dataset.drinkPay).toBe('SLIP');
    expect(screen.getByTestId('counter-details-drink-text').textContent).toBe('counterTablet.details.drinkSlip');
  });

  it('陽性対照: 対象外（null）はいつもの緑の礼の帯・確定前は釦', () => {
    const view = render(<DetailsFace {...props} awaitingPc drinkNotice={null} />);
    expect(screen.queryByTestId('counter-details-drink')).toBeNull();
    expect(screen.getByText('counterTablet.details.awaitingSlip')).toBeTruthy();
    view.rerender(<DetailsFace {...props} awaitingPc={false} drinkNotice={CASH} />);
    expect(screen.queryByTestId('counter-details-drink')).toBeNull();
    expect(screen.getByTestId('counter-details-ok')).toBeTruthy();
  });
});

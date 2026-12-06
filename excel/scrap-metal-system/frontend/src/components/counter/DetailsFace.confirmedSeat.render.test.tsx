// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';
import { COUNTER_DRINK_BAND_HEIGHT } from './CounterDrinkBand';

/**
 * 明細を確かめた後のいつもの緑の帯（裁定 89・264）は、確定前の「合図の 1 行 48px ＋ 確定する」と同じ高さの席に置く（裁定 111）。
 * 帯そのものは 72px のまま（264④）で席の下へ寄せる。以前は帯が 72px の席しか取らず、
 * 「確定する」を押すと表の箱が 48px 伸び、合計が下へ動いていた（大王 11-22 評論頁 20 と 21 の比較）。
 */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
afterEach(cleanup);

const ITEMS = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];
const props = { items: ITEMS as never, total: '¥18,600', onConfirm: vi.fn(), onBack: vi.fn() };

describe('確定後の緑の帯の席', () => {
  it('🔴 席は確定前の釦の帯と同じ高さ（飲み物の帯と同じ値）・帯は 72px のまま下へ寄せる', () => {
    render(<DetailsFace {...props} awaitingPc drinkNotice={null} />);
    const band = screen.getByTestId('counter-details-confirmed').closest('[role="status"]') as HTMLElement;
    const seat = band.closest('[data-confirmed-seat]') as HTMLElement | null;
    expect(seat).not.toBeNull();
    expect(seat!.style.height).toBe(COUNTER_DRINK_BAND_HEIGHT);
    expect(seat!.className).toContain('justify-end');
    expect(band.style.minHeight).toBe('var(--counter-primary-h, 72px)');
    expect(band.className).not.toContain('h-full');
  });

  it('陽性対照: 確定前は釦・席は無い', () => {
    const { container } = render(<DetailsFace {...props} awaitingPc={false} drinkNotice={null} />);
    expect(screen.getByTestId('counter-details-ok')).toBeTruthy();
    expect(container.querySelector('[data-confirmed-seat]')).toBeNull();
  });
});

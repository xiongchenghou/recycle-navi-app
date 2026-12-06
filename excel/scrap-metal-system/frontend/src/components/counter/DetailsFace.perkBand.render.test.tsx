// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';
import { COUNTER_DRINK_BAND_HEIGHT } from './CounterDrinkBand';
import type { CounterPerkView } from './CounterPerkTray';
import type { PerkPhase } from '../../utils/counterPerkFlow';
import type { CounterDrinkNotice } from '../../utils/counterDrinkPerk';

/**
 * 5 万以上の特典の帯の席（裁定 111）: 開場・盆・大きく の間も帯と同じ高さの席を置き、
 * 重ねた層を閉じて帯が出ても表・合計は 1px も動かない。飲み物の帯（#1103）とも同じ高さ。
 */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', locale: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
afterEach(cleanup);

const ITEMS = [{ productName: '上銅', netWeight: '40.0', unitPrice: '1500', amount: '60000' }];
const props = { items: ITEMS as never, total: '¥60,000', onConfirm: vi.fn(), onBack: vi.fn() };
const CASH: CounterDrinkNotice = { pay: 'CASH', cue: 'p17_drink_cash', textKey: 'counterTablet.details.drinkCash' };

const perk = (phase: PerkPhase, choice: CounterPerkView['flow']['choice'] = null): CounterPerkView => ({
  flow: { phase, since: 0, choice, timedOut: false },
  tray: { items: [{ id: 7, nameJa: '緑茶', drink: true }], allDrink: true, openVideo: 'B' },
  pay: 'CASH',
  onChoose: vi.fn(),
  onReopen: vi.fn(),
  onBack: vi.fn(),
});

describe('特典の帯の席（裁定 111）', () => {
  it('🔴 開場・盆・大きく の間は帯と同じ高さの席が在る（帯が出るまで空けない）', () => {
    for (const phase of ['open', 'pick', 'confirm'] as const) {
      const view = render(<DetailsFace {...props} awaitingPc drinkNotice={null} perk={perk(phase, phase === 'confirm' ? 7 : null)} />);
      const slot = screen.getByTestId('counter-perk-band-slot');
      expect(slot.style.height).toBe(COUNTER_DRINK_BAND_HEIGHT);
      expect(screen.getByTestId('counter-actions').contains(slot)).toBe(true);
      view.unmount();
    }
  });

  it('🔴 席 → 帯へ替わっても同じ高さ・表と帯の器は同じ DOM のまま', () => {
    const view = render(<DetailsFace {...props} awaitingPc drinkNotice={null} perk={perk('confirm', 7)} />);
    const table = screen.getByTestId('counter-details-table');
    const actions = screen.getByTestId('counter-actions');
    expect(screen.getByTestId('counter-perk-band-slot').style.height).toBe(COUNTER_DRINK_BAND_HEIGHT);
    view.rerender(<DetailsFace {...props} awaitingPc drinkNotice={null} perk={perk('band', 7)} />);
    expect(screen.queryByTestId('counter-perk-band-slot')).toBeNull();
    expect(screen.getByTestId('counter-perk-band').style.height).toBe(COUNTER_DRINK_BAND_HEIGHT);
    expect(screen.getByTestId('counter-details-table')).toBe(table);
    expect(screen.getByTestId('counter-actions')).toBe(actions);
  });

  it('🔴 大きくの頁に「明細に戻る」が最初から在り・浮き層（他を押さない）・押せば onBack だけ', () => {
    const view = perk('confirm', 7);
    render(<DetailsFace {...props} awaitingPc drinkNotice={null} perk={view} />);
    const back = screen.getByTestId('counter-perk-back');
    expect(back.textContent).toBe('counterTablet.perk.backToDetails');
    expect(back.className).toContain('absolute');
    expect(screen.getByTestId('counter-perk-confirm').contains(back)).toBe(true);
    fireEvent.click(back);
    expect(view.onBack).toHaveBeenCalledTimes(1);
    expect(view.onChoose).not.toHaveBeenCalled();
  });

  it('陽性対照: 盆・開場には「明細に戻る」は無い', () => {
    for (const phase of ['open', 'pick'] as const) {
      const v = render(<DetailsFace {...props} awaitingPc drinkNotice={null} perk={perk(phase)} />);
      expect(screen.queryByTestId('counter-perk-back')).toBeNull();
      v.unmount();
    }
  });

  it('陽性対照: 特典なし（飲み物の帯）も同じ高さ', () => {
    render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} perk={null} />);
    expect(screen.getByTestId('counter-details-drink').style.height).toBe(COUNTER_DRINK_BAND_HEIGHT);
    expect(screen.queryByTestId('counter-perk-band-slot')).toBeNull();
  });
});

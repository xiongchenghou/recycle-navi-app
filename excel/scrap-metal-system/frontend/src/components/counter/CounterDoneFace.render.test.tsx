// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CounterDoneFace } from './CounterDoneFace';
import { counterDoneView } from '../../utils/counterDone';

vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'ja-JP', setLocale: () => {} }) }));
afterEach(cleanup);

describe('G4 完了の面', () => {
  it('買取: ✓・見出し・伝票と代金の 2 枚・次回の一言なし', () => {
    render(<CounterDoneFace view={counterDoneView({ sale: false, keyedPhone: false, pay: 'CASH' })} />);
    expect(screen.getByText('counterTablet.done.title')).toBeTruthy();
    expect(screen.getByTestId('counter-done-card-slip').textContent).toBe('counterTablet.done.card.slip');
    expect(screen.getByTestId('counter-done-card-payment').textContent).toBe('counterTablet.done.card.payment');
    expect(screen.queryByTestId('counter-done-next-time')).toBeNull();
    const svg = screen.getByTestId('counter-done').querySelector('svg')!;
    expect(svg.querySelector('.counter-done-ring')).toBeTruthy();
    expect(svg.querySelector('.counter-done-tick')).toBeTruthy();
  });

  it('番号を打った客には次回の一言', () => {
    render(<CounterDoneFace view={counterDoneView({ sale: false, keyedPhone: true, pay: 'CASH' })} />);
    expect(screen.getByTestId('counter-done-next-time').textContent).toBe('counterTablet.done.nextTime');
  });

  it('販売は伝票の 1 枚だけ・代金の話をしない', () => {
    render(<CounterDoneFace view={counterDoneView({ sale: true, keyedPhone: true, pay: 'CASH' })} />);
    expect(screen.getByTestId('counter-done-card-slip')).toBeTruthy();
    expect(screen.queryByTestId('counter-done-card-payment')).toBeNull();
    expect(screen.queryByTestId('counter-done-next-time')).toBeNull();
  });
});

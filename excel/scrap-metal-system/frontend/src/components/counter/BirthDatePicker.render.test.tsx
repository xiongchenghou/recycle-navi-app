// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BirthDatePicker } from './BirthDatePicker';

/** 草稿 F（大王 2026-09-26 19:3x）: 年 → 月 → 日。大字は和暦・小字は西暦。判断は utils/birthDatePicker.ts */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
afterEach(cleanup);
const TODAY = new Date(2026, 8, 26);

describe('生年月日を年から選ぶ', () => {
  it('🔴 空で開くと年の段・昭和の頁。年 → 月 → 日と押すと YYYY-MM-DD が決まる', () => {
    const onChange = vi.fn();
    render(<BirthDatePicker value="" onChange={onChange} today={TODAY} />);
    expect(screen.getByTestId('birth-era-showa').getAttribute('aria-pressed')).toBe('true');
    const y1970 = screen.getByTestId('birth-year-1970');
    expect(y1970.textContent).toContain('45');     // 大字は和暦
    expect(y1970.textContent).toContain('1970');   // 小字は西暦
    fireEvent.click(y1970);
    fireEvent.click(screen.getByTestId('birth-month-3'));
    expect(screen.getAllByTestId(/^birth-day-/)).toHaveLength(31);
    fireEvent.click(screen.getByTestId('birth-day-12'));
    expect(onChange).toHaveBeenLastCalledWith('1970-03-12');
  });

  it('平成の頁は 2008（平成 20 年）まで', () => {
    render(<BirthDatePicker value="" onChange={() => {}} today={TODAY} />);
    fireEvent.click(screen.getByTestId('birth-era-heisei'));
    expect(screen.getByTestId('birth-year-2008')).toBeTruthy();
    expect(screen.queryByTestId('birth-year-2009')).toBeNull();
  });

  it('2 月は閏年に合わせて日数が変わる', () => {
    render(<BirthDatePicker value="" onChange={() => {}} today={TODAY} />);
    fireEvent.click(screen.getByTestId('birth-era-heisei'));
    fireEvent.click(screen.getByTestId('birth-year-2000'));
    fireEvent.click(screen.getByTestId('birth-month-2'));
    expect(screen.getAllByTestId(/^birth-day-/)).toHaveLength(29);
  });

  it('選んだ枠を押すとその段へ戻れる（最初からやり直さない）', () => {
    const onChange = vi.fn();
    render(<BirthDatePicker value="1970-03-12" onChange={onChange} today={TODAY} />);
    fireEvent.click(screen.getByTestId('birth-slot-month'));
    fireEvent.click(screen.getByTestId('birth-month-4'));
    fireEvent.click(screen.getByTestId('birth-day-30'));
    expect(onChange).toHaveBeenLastCalledWith('1970-04-30');
  });

  it('年を変えて日が在り得なくなったら日を外す（2/29 → 平年）', () => {
    const onChange = vi.fn();
    render(<BirthDatePicker value="2000-02-29" onChange={onChange} today={TODAY} />);
    fireEvent.click(screen.getByTestId('birth-slot-year'));
    fireEvent.click(screen.getByTestId('birth-year-2001'));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('「入れない」を押すと呼ぶ側へ知らせる（任意欄・空＝聞いていない）', () => {
    const onSkip = vi.fn();
    render(<BirthDatePicker value="" onChange={() => {}} onSkip={onSkip} today={TODAY} />);
    fireEvent.click(screen.getByTestId('birth-skip'));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

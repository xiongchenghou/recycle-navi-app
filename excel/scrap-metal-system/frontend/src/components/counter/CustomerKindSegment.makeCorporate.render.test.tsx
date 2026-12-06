// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CustomerKindSegment from './CustomerKindSegment';

/**
 * 「法人ですか？」の「法人にする」釦（大王 2026-10-18 草稿 A 版）。
 * 受付が OCR を押さえている間（客区が錠の間）は区分の段と同じく押せない —— 送った後に区分だけ変わるのを防ぐ。
 */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }) }));
afterEach(cleanup);

describe('CustomerKindSegment の「法人ですか？」釦', () => {
  it('🔴 注意の字と釦は 1 つに合成（27 寸の 300px 区で日・英が切れたため・大王 10-18 夜「合成一个黄按钮」）', () => {
    render(<CustomerKindSegment value="INDIVIDUAL" hint="maybeCorporate" onChange={() => {}} />);
    const button = screen.getByTestId('customer-kind-make-corporate');
    expect(button.textContent).toBe('counterKind.maybeCorporate');
    expect(button.getAttribute('title')).toBe('counterKind.maybeCorporateHint');
    expect(screen.queryByTestId('customer-kind-hint')).toBeNull();
  });
  it('🔴 既に点いている区分をもう一度押しても「選んだ」として返す（自動の個人を「個人」と決めて釦を消せる）', () => {
    const onChange = vi.fn();
    render(<CustomerKindSegment value="INDIVIDUAL" hint="maybeCorporate" onChange={onChange} />);
    fireEvent.click(screen.getByTestId('customer-kind-INDIVIDUAL'));
    expect(onChange).toHaveBeenCalledWith('INDIVIDUAL');
  });
  it('🔴 錠の間は押せず、押しても区分は変わらない', () => {
    const onChange = vi.fn();
    render(<CustomerKindSegment value="INDIVIDUAL" hint="maybeCorporate" disabled onChange={onChange} />);
    const button = screen.getByTestId('customer-kind-make-corporate') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('錠でなければ押せて、押すと法人を返す', () => {
    const onChange = vi.fn();
    render(<CustomerKindSegment value="INDIVIDUAL" hint="maybeCorporate" onChange={onChange} />);
    const button = screen.getByTestId('customer-kind-make-corporate') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledWith('CORPORATE');
  });
});

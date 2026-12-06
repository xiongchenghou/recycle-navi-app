// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CustomerKindSegment from './CustomerKindSegment';

/**
 * 開単の客区（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN ①）: 切替は顧客名の見出しの直後（toggle）、
 * 「法人ですか？」等の提示は「OCR へ渡す」の上の行（hint）。同じ部品を 2 か所で描き、片方にもう片方が混ざらないこと。
 */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }) }));
afterEach(cleanup);

describe('CustomerKindSegment の part', () => {
  it('🔴 toggle は区分の 3 釦だけ（提示は出さない）・見出しの行で縮む印 slip-kind-toggle を持つ', () => {
    const onChange = vi.fn();
    render(<CustomerKindSegment part="toggle" value="INDIVIDUAL" hint="maybeCorporate" onChange={onChange} />);
    const group = screen.getByTestId('customer-kind');
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(group.className).toContain('slip-kind-toggle');
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(3);
    expect(screen.queryByTestId('customer-kind-make-corporate')).toBeNull();
    fireEvent.click(screen.getByTestId('customer-kind-CORPORATE'));
    expect(onChange).toHaveBeenCalledWith('CORPORATE');
  });
  it('🔴 hint は提示と小札だけ（区分の釦は出さない）・C 区の行の器 entry-zone-c__kind を保つ', () => {
    render(<CustomerKindSegment part="hint" value="INDIVIDUAL" hint="maybeCorporate" onChange={() => {}}>
      <span data-testid="chip">🚚</span>
    </CustomerKindSegment>);
    const row = screen.getByTestId('customer-kind-hints');
    expect(row.className).toContain('entry-zone-c__kind');
    expect(row.querySelector('[role="radio"]')).toBeNull();
    expect(screen.getByTestId('customer-kind-make-corporate')).toBeTruthy();
    expect(screen.getByTestId('chip')).toBeTruthy();
    expect(screen.queryByTestId('customer-kind')).toBeNull();
  });
  it('既定（both）は従来どおり 1 か所に両方', () => {
    render(<CustomerKindSegment value="INDIVIDUAL" hint="maybeCorporate" onChange={() => {}} />);
    const box = screen.getByTestId('customer-kind');
    expect(box.querySelectorAll('[role="radio"]')).toHaveLength(3);
    expect(box.querySelector('[data-testid="customer-kind-make-corporate"]')).toBeTruthy();
  });
});

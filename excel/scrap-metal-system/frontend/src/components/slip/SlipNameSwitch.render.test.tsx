// @vitest-environment jsdom
//
// 開単の「名義 屋号｜個人」開関（D 草稿 v2 K6t6ZYrWzBgCeAp5Jvw8Ma・裁定 171〔仮番〕）。
// 見るのは ①屋号／個人の字と押した状態 ②押せば onChange（押されている方は呼ばない）③幅が固定（裁定 111）④個人の札の字（#1257 意見③で長い字を廃止）。
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import SlipNameSwitch, { SlipPersonalChip } from './SlipNameSwitch';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('SlipNameSwitch', () => {
  it('既定は屋号が押された状態・個人を押すと PERSONAL を返す', () => {
    const onChange = vi.fn();
    const r = render(<SlipNameSwitch mode="TRADE" onChange={onChange} />);
    const trade = r.getByTestId('slip-name-mode-trade');
    const personal = r.getByTestId('slip-name-mode-personal');
    expect(r.getByTestId('slip-name-switch').textContent).toBe('名義屋号個人');
    expect(trade.getAttribute('aria-checked')).toBe('true');
    expect(personal.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(trade);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(personal);
    expect(onChange).toHaveBeenCalledWith('PERSONAL');
  });

  it('個人は橙・釦の外寸は名義で変わらない（56×40px・1600px 未満は 44×40px）', () => {
    const r = render(<SlipNameSwitch mode="PERSONAL" onChange={() => {}} />);
    const personal = r.getByTestId('slip-name-mode-personal');
    expect(personal.className).toContain('bg-[#c46a00]');
    for (const id of ['slip-name-mode-trade', 'slip-name-mode-personal']) {
      expect(r.getByTestId(id).className).toMatch(/\bh-10\b/);
      expect(r.getByTestId(id).className).toMatch(/(^| )w-11( |$)/);
      expect(r.getByTestId(id).className).toContain('min-[1600px]:w-14');
    }
  });

  it('個人名義の札は幅固定で「番号なし」と言う（どの幅でも短い字・長い文は提示へ）', () => {
    const r = render(<SlipPersonalChip />);
    const chip = r.getByTestId('slip-name-personal-chip');
    expect(chip.textContent).toBe('個人・番号なし');
    expect(chip.getAttribute('title')).toContain('今回 個人名義・番号なし');
    expect(chip.className).toContain('w-[118px]');
  });
});

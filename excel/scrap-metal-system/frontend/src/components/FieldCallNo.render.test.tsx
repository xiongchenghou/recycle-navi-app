// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTabChip } from './FieldTabBadge';
import FieldWorkBand from './counter/FieldWorkBand';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { FieldWorkRef, SlipTabState } from '../types';
import shellCss from '../styles/entry-shell.css?raw';
import tabBarSrc from './TabBar.tsx?raw';

vi.mock('../utils/fieldLaunchActions', () => ({ returnTabToField: vi.fn(), cancelTabReturn: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const tab = (field: Partial<FieldWorkRef>) =>
  ({ id: 't1', plateNo: '8', createdAt: 0, slipStatus: 'INPUTTING', fieldWork: { workId: 'w', shiftId: 's', ...field } }) as unknown as SlipTabState;
const cno = (c: HTMLElement) => c.querySelector('[data-field-call-no]');

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

/** 外場の呼び番号の赤丸（大王 10-27 問答卡・D 草稿 UF5xw3） */
describe('外場の呼び番号の赤丸', () => {
  it('タブの黄札: 番号は札の中・「外場」の後ろ。番号の無い（配布前に開いた）タブは札だけ', () => {
    const { container, rerender } = render(<FieldTabChip callNumber={3} />);
    const chip = container.querySelector('[data-field-chip]')!;
    expect(chip.lastElementChild).toBe(cno(container));
    expect(cno(container)!.textContent).toBe('3');
    expect(chip.className).toContain('field-tab-chip--numbered');
    expect(chip.querySelector('.field-tab-chip__word')!.textContent).toBe('外場');
    rerender(<FieldTabChip />);
    expect(cno(container)).toBeNull();
    expect(container.querySelector('[data-field-chip]')!.className).not.toContain('field-tab-chip--numbered');
    expect(container.querySelector('[data-field-chip]')!.textContent).toBe('外場');
  });

  it('3 桁もそのまま出す（丸は CSS で錠剤形に伸びる）', () => {
    const { container } = render(<FieldTabChip callNumber={128} />);
    expect(cno(container)!.textContent).toBe('128');
  });

  it('TabBar は fieldWork.callNumber を札へ渡す', () => {
    expect(tabBarSrc).toContain('<FieldTabChip callNumber={tab.fieldWork?.callNumber} />');
  });

  it('外場の線: 通常は札の中・戻し中（橙）は帯の先頭。番号は戻し中も同じ', () => {
    const { container, rerender } = render(<FieldWorkBand tab={tab({ callNumber: 7 })} />);
    const n = cno(container)!;
    expect(n.textContent).toBe('7');
    expect(n.parentElement!.className).toContain('field-band-chip');
    rerender(<FieldWorkBand tab={tab({ callNumber: 7, returnedAt: 1 })} />);
    const band = container.querySelector('[data-field-band="returned"]')!;
    expect(band.firstElementChild).toBe(cno(container));
    expect(cno(container)!.textContent).toBe('7');
    expect(cno(container)!.className).toContain('field-call-no--lg');
  });

  it('外場の線も番号が無ければ丸を出さない', () => {
    const { container } = render(<FieldWorkBand tab={tab({})} />);
    expect(container.querySelector('[data-field-band="normal"]')).not.toBeNull();
    expect(cno(container)).toBeNull();
  });

  it('CSS: 赤丸の形・タブ 240px 未満で「外場」の字と絵を畳む（番号のある札だけ）', () => {
    expect(shellCss).toMatch(/\.field-call-no \{[^}]*height: 18px; min-width: 18px; padding: 0 4px; border-radius: 9px;[^}]*background: #d70015;/);
    expect(shellCss).toMatch(/\.entry-shell \.entry-tab\[data-field-tab\] \{ container-type: inline-size; \}/);
    expect(shellCss).toMatch(/@container \(max-width: 239px\) \{\s*\.field-tab-chip--numbered \.field-tab-chip__word,\s*\.field-tab-chip--numbered \.field-tab-chip__icon \{ display: none; \}/);
  });
});

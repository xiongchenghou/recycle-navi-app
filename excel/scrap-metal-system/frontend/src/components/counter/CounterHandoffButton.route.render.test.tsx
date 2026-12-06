// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import CounterHandoffButton from './CounterHandoffButton';

/**
 * 「OCR へ渡す」に iPad の道を書く（大王 2026-12-06・D 草稿 ULHYW7Eg）。
 * 卡答: ① 字で書く ③ 幅は一番長い組に固定（道が変わっても 1px も動かない・裁定 111）④ 使える＋電話なしは緑＋「電話なし」。2 段目は作らない。
 */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }) }));
afterEach(cleanup);

const entry = { ready: true, hintKey: 'counterHandoff.sendNamedHint', labelKey: 'counterHandoff.send' } as const;
const button = () => screen.getByTestId('counter-handoff');

describe('CounterHandoffButton の道', () => {
  it('🔴 使える老客は緑で「そのまま確認」、電話なしは同じ行に小札', () => {
    render(<CounterHandoffButton entry={entry} onClick={() => {}} route={{ route: 'CONFIRM', chip: 'NO_PHONE' }} />);
    expect(button().getAttribute('data-route')).toBe('CONFIRM');
    expect(button().className).toContain('bg-green-700');
    expect(button().textContent).toBe('counterHandoff.route.CONFIRMcounterHandoff.chip.NO_PHONE');
    expect(screen.getByTestId('counter-handoff-chip').textContent).toBe('counterHandoff.chip.NO_PHONE');
  });
  it('使えない老客は青で「証明書を読む」＋理由', () => {
    render(<CounterHandoffButton entry={entry} onClick={() => {}} route={{ route: 'SCAN', chip: 'EXPIRED' }} />);
    expect(button().className).toContain('bg-blue-600');
    expect(button().textContent).toContain('counterHandoff.route.SCAN');
    expect(screen.getByTestId('counter-handoff-chip').textContent).toBe('counterHandoff.chip.EXPIRED');
  });
  it('🔴 判らない（null）・灰色の間は今までの字だけ', () => {
    const { rerender } = render(<CounterHandoffButton entry={entry} onClick={() => {}} route={null} />);
    expect(button().textContent).toBe('counterHandoff.send');
    rerender(<CounterHandoffButton entry={{ ...entry, ready: false }} onClick={() => {}} route={{ route: 'CONFIRM' }} />);
    expect(button().textContent).toBe('counterHandoff.send');
    expect(button().className).not.toContain('bg-green-700');
  });
  it('🔴 幅の見本は全部の道と小札を持ち、字は ::before（読み上げ・検索に出ない）', () => {
    render(<CounterHandoffButton entry={entry} onClick={() => {}} route={null} />);
    const reserves = Array.from(button().querySelectorAll('[data-reserve]')).map(e => e.getAttribute('data-reserve'));
    for (const k of ['CONFIRM', 'SCAN', 'COMPANY', 'DETAILS']) expect(reserves).toContain(`counterHandoff.route.${k}`);
    for (const k of ['NO_PHONE', 'EXPIRED', 'EXPIRY_UNKNOWN', 'UNVERIFIED', 'NO_ADDRESS']) expect(reserves).toContain(`counterHandoff.chip.${k}`);
    expect(screen.getByRole('button').getAttribute('title')).toBe('counterHandoff.sendNamedHint');
    expect(screen.getByRole('button', { name: 'counterHandoff.send' })).toBeTruthy();
  });
});

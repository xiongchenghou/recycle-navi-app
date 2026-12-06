// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CompanyVehicleBar, CompanyVehicleChip } from './CompanyVehicleBar';

/** 会社名義の車の黄条（大王 2026-10-27・D 草稿 ③）。浮く（absolute）・3 つの出口がそれぞれ別の手当てを呼ぶ */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => p ? `${k}${JSON.stringify(p)}` : k, lang: 'ja-JP', setLang: () => {} }) }));
afterEach(cleanup);

describe('CompanyVehicleBar', () => {
  it('🔴 浮く層（absolute）で、会社名に下線・3 つの釦がそれぞれ別の手当て', () => {
    const asDriver = vi.fn(), asIndividual = vi.fn(), close = vi.fn();
    render(<CompanyVehicleBar plateText="1234 練馬 500 あ" companyName="合成運輸" busy={false}
      onAsDriver={asDriver} onAsIndividual={asIndividual} onClose={close} />);
    const bar = screen.getByTestId('company-vehicle-bar');
    expect(bar.className).toContain('absolute');
    expect(bar.querySelector('u')?.textContent).toBe('合成運輸');
    expect(bar.textContent).toContain('1234 練馬 500 あ');
    fireEvent.click(screen.getByTestId('company-vehicle-as-driver'));
    fireEvent.click(screen.getByTestId('company-vehicle-as-individual'));
    fireEvent.click(screen.getByTestId('company-vehicle-close'));
    expect([asDriver.mock.calls.length, asIndividual.mock.calls.length, close.mock.calls.length]).toEqual([1, 1, 1]);
  });
  it('🔴 処理中は 2 つの選択を押せない（× は押せる）', () => {
    const asDriver = vi.fn();
    render(<CompanyVehicleBar plateText="1" companyName="X" busy onAsDriver={asDriver} onAsIndividual={() => {}} onClose={() => {}} />);
    expect((screen.getByTestId('company-vehicle-as-driver') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('company-vehicle-as-individual') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('company-vehicle-close') as HTMLButtonElement).disabled).toBe(false);
  });
  it('小札を押すと開き直す', () => {
    const open = vi.fn();
    render(<CompanyVehicleChip companyName="合成運輸" onOpen={open} />);
    fireEvent.click(screen.getByTestId('company-vehicle-chip'));
    expect(open).toHaveBeenCalledTimes(1);
  });
});

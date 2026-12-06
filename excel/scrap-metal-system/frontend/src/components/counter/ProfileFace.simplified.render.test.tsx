// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }));
afterEach(cleanup);
const base = { name: '合成 太郎', address: '本人住所', phone: '09011112222',
  plate: { region: '', plateClass: '', kana: '', plateNo: '1234' }, fromIdDoc: true,
  onChangeName: vi.fn(), onChangeAddress: vi.fn(), onChangePhone: vi.fn(),
  onConfirm: vi.fn(), onBack: null };
it.each(['INDIVIDUAL', 'SOLE_PROPRIETOR', 'CORPORATE'] as const)('%s は職業を尋ねず本人情報で進める', registrationKind => {
  render(<ProfileFace {...base} registrationKind={registrationKind}/>);
  expect(screen.queryByTestId('counter-row-occupation')).toBeNull();
  expect((screen.getByTestId('counter-profile-ok') as HTMLButtonElement).disabled).toBe(false);
});
it('会社は名前だけを読み取り専用で表示し、本人の住所と電話は保持する', () => {
  const company = { name: '合成会社', address: '会社の住所', phone: '000-0000-9999' };
  render(<ProfileFace {...base} registrationKind="CORPORATE" companySummary={company}/>);
  const summary = screen.getByTestId('counter-company-summary');
  expect(summary.textContent).toContain('合成会社');
  expect(summary.textContent).not.toContain('会社の住所');
  expect(summary.textContent).not.toContain('000-0000-9999');
  expect(within(summary).queryByRole('button')).toBeNull();
  expect(screen.getByTestId('counter-row-address-value').textContent).toBe('本人住所');
});
it('PC会社待ちでも本人編集はでき、会社が決まるまで署名へ進めない', () => {
  const pending = { companyPending: true };
  render(<ProfileFace {...base} {...pending} registrationKind="CORPORATE" registrationCanConfirm={false}/>);
  expect((screen.getByTestId('counter-profile-ok') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId('counter-company-pending').textContent).toContain('waitingForStaff');
  fireEvent.click(screen.getByTestId('counter-row-name-edit'));
    expect(screen.getByTestId('handwriting-original').textContent).toContain('合成 太郎');
  expect(screen.getByTestId('handwriting-keyboard-input')).toBeTruthy();
});

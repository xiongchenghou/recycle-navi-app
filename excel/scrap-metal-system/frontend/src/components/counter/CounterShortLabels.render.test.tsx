// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { translate, type TranslationKey } from '../../i18n';
import { ProfileFace } from './CounterFaces';
import { AddressPicker } from './AddressPicker';
import type { PostalApi } from '../../api/postal';

vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({
  t: (key: TranslationKey) => translate('ja-JP', key), locale: 'ja-JP', setLocale: () => {},
}) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
afterEach(cleanup);

it('本人資料の編集釦は「修正／入力」で、同じ入力面板を開く（ナンバーは客が入れない・2026-10-18）', () => {
  render(<ProfileFace name="合成 太郎" address="合成市" phone=""
    plate={{ region: '', plateClass: '', kana: '', plateNo: '' }} fromIdDoc
    onChangeName={vi.fn()} onChangeAddress={vi.fn()} onChangePhone={vi.fn()}
    onConfirm={vi.fn()} onBack={vi.fn()} />);
  expect(screen.getByTestId('counter-row-name-edit').textContent).toBe('修正');
  expect(screen.getByTestId('counter-row-phone-edit').textContent).toBe('入力');
  expect(screen.queryByTestId('counter-row-plate-edit')).toBeNull();
  expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
  fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
  expect(screen.getByTestId('counter-phone-pad')).toBeTruthy();
  fireEvent.click(screen.getByTestId('counter-phone-back'));
  fireEvent.click(screen.getByTestId('counter-row-name-edit'));
  expect(screen.getByTestId('counter-profile-editor')).toBeTruthy();
});

it('住所の短い経路名でも郵便番号と選択式を同じ手数で往復できる', () => {
  const api: PostalApi = { regions: vi.fn<PostalApi['regions']>(() => new Promise(() => {})), byCode: vi.fn(), cities: vi.fn(), towns: vi.fn() };
  render(<AddressPicker api={api} t={key => translate('ja-JP', key)} onDone={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.getByTestId('address-picker-cancel').textContent).toBe('閉じる');
  const choose = screen.getByText('郵便番号がわからない');
  fireEvent.click(choose);
  expect(screen.getByTestId('address-back-to-code').textContent).toBe('← 郵便番号で入力');
  fireEvent.click(screen.getByTestId('address-back-to-code'));
  expect(screen.getByTestId('address-num-1')).toBeTruthy();
});

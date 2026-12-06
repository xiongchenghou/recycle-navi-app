// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { ContactFace, ProfileFace } from './CounterFaces';
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'ja-JP', setLocale: () => {} }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
afterEach(cleanup);
const base = {name:'合成 太郎',address:'合成市',phone:'09000000000',
  plate:{region:'相模',plateClass:'300',kana:'さ',plateNo:'1234'},fromIdDoc:true,
  onChangeName:vi.fn(),onChangeAddress:vi.fn(),onChangePhone:vi.fn(),onConfirm:vi.fn(),onBack:vi.fn()};

it('不足欄があっても確認頁を表示し、客が入力を押すまで鍵盤は開かない', () => {
  render(<ProfileFace {...base} phone=""/>);
  expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
  expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
  expect(screen.queryByTestId('counter-profile-editor')).toBeNull();
  expect(screen.queryByTestId('counter-profile-ready-panel')).toBeNull();
});
it('nameは専用の整頁へ替わり、戻ると資料頁へ帰る', () => {
  render(<ProfileFace {...base}/>);
  fireEvent.click(screen.getByTestId('counter-row-name-edit'));
  expect(screen.queryByTestId('counter-profile-list')).toBeNull();
  const editor = screen.getByTestId('counter-profile-editor');
  expect(editor.className).not.toContain('counter-edit-panel');
  fireEvent.click(within(editor).getByTestId('handwriting-back'));
  expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
});
it('🔴 addressは確認頁の上のカード（大王 10-16 草稿 v2）: 確認頁は下に残り、閉じるとカードだけ消える', () => {
  render(<ProfileFace {...base}/>);
  fireEvent.click(screen.getByTestId('counter-row-address-edit'));
  expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
  const editor = screen.getByTestId('counter-profile-editor');
  expect(editor.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute','inset-0','z-10']));
  fireEvent.click(within(editor).getByTestId('address-picker-cancel'));
  expect(screen.queryByTestId('counter-profile-editor')).toBeNull();
  expect(screen.getByTestId('counter-profile-list')).toBeTruthy();
});
it('電話は11桁まで同じ全画面で入力し、完了も戻るも値を保って確認頁へ帰る', () => {
  function Visit() { const [phone,setPhone]=useState(''); return <ProfileFace {...base} phone={phone} onChangePhone={setPhone}/>; }
  render(<Visit/>);
  fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
  const pad = screen.getByTestId('counter-phone-pad');
  expect(pad.className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed','inset-x-0','bottom-0','top-[var(--counter-header-h,0px)]','z-10']));
  for(const digit of '09012345678') fireEvent.click(screen.getByTestId(`counter-phone-key-${digit}`));
  expect(screen.getByTestId('counter-phone-pad')).toBe(pad);
  expect(screen.getByTestId('counter-phone-value').textContent).toBe('090-1234-5678');
  fireEvent.click(screen.getByTestId('counter-phone-done'));
  expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
  expect(screen.queryByTestId('counter-profile-editor')).toBeNull();
  expect(screen.getByTestId('counter-row-phone-value').textContent).toBe('090-1234-5678');
  fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
  fireEvent.click(screen.getByTestId('counter-phone-key-back'));
  fireEvent.click(screen.getByTestId('counter-phone-back'));
  fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
  expect(screen.getByTestId('counter-phone-value').textContent?.replace(/-/g,'')).toBe('0901234567');
});
it('法人を即時に選び、整頁で保存した本人情報は名義を切り替えても残る', () => {
  function Visit() {
    const [kind,setKind] = useState<'INDIVIDUAL'|'CORPORATE'|'SOLE_PROPRIETOR'>('CORPORATE');
    const [name,setName] = useState(base.name);
    return <ProfileFace {...base} name={name} onChangeName={setName} registrationKind={kind} onPickRegistrationKind={setKind} />;
  }
  render(<Visit/>);
  expect(screen.getByTestId('counter-kind-CORPORATE').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByTestId('counter-row-occupation')).toBeNull();
  fireEvent.click(screen.getByTestId('counter-row-name-edit'));
  fireEvent.change(within(screen.getByTestId('counter-profile-editor')).getByRole('textbox'),{target:{value:'本人手修正'}});
  fireEvent.click(screen.getByTestId('handwriting-adopt'));
  fireEvent.click(screen.getByTestId('counter-kind-INDIVIDUAL'));
  expect(screen.getByTestId('counter-row-name-value').textContent).toBe('本人手修正');
  expect(screen.queryByTestId('counter-row-occupation')).toBeNull();
  expect(screen.queryByTestId('counter-kind-next')).toBeNull();
});

it.each(['contactName','contactFurigana','contactBirthDate'])('担当者の%sも整頁で編集して確認へ戻る', kind => {
  const back=vi.fn();
  render(<ContactFace name="合成 来店" furigana="ゴウセイ" birthDate="1980-01-02" phone="09000000000"
    onChangeName={vi.fn()} onChangeFurigana={vi.fn()} onChangeBirthDate={vi.fn()} onChangePhone={vi.fn()}
    onConfirm={vi.fn()} onBack={back}/>);
  fireEvent.click(screen.getByTestId(`counter-row-${kind}-edit`));
  expect(screen.queryByTestId('counter-contact-list')).toBeNull();
  expect(screen.getByTestId('counter-contact-editor').className).toContain('h-full');
  fireEvent.click(screen.getByTestId('counter-contact-edit-back'));
  expect(screen.getByTestId('counter-contact-list')).toBeTruthy();
  expect(back).not.toHaveBeenCalled();
});

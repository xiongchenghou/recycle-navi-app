// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';

const picker = vi.hoisted(() => ({ props: null as null | { initial: object; onDone: (value: string) => void; onCancel: () => void; onPartialEdit?: () => void } }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, lang: 'ja-JP', setLang: () => {} }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
vi.mock('./AddressPicker', () => ({ AddressPicker: (props: NonNullable<typeof picker.props>) => {
  picker.props = props;
  return <div data-testid="address-picker"><button data-testid="address-picker-cancel" onClick={props.onCancel}>戻る</button>
    <button data-testid="address-picker-save" onClick={() => props.onDone('合成県別市3-4')}>選択完了</button>
    {props.onPartialEdit && <button data-testid="address-partial-edit" onClick={props.onPartialEdit}>一部だけ直す</button>}</div>;
} }));
beforeEach(() => { picker.props = null; });
afterEach(cleanup);
const original = '合成県合成市一丁目2番3号 建物Ａ';
const base = { name: '合成 太郎', phone: '09000000000', plate: { region: '', plateClass: '', kana: '', plateNo: '1234' },
  fromIdDoc: true, onChangeName: vi.fn(), onChangePhone: vi.fn(), onConfirm: vi.fn(), onBack: null };

function visit() {
  const changed = vi.fn();
  function Visit() { const [address, setAddress] = useState(original);
    return <ProfileFace {...base} sessionId="receipt-A" address={address} onChangeAddress={value => { changed(value); setAddress(value); }} />;
  }
  const rendered = render(<Visit />);
  fireEvent.click(screen.getByTestId('counter-row-address-edit'));
  fireEvent.click(screen.getByTestId('address-partial-edit'));
  return { changed, ...rendered };
}
/** 修正を開く → カードは郵便番号の選択器で開く → 副の釦「一部だけ直す」で部分訂正へ */
function openPartial() {
  fireEvent.click(screen.getByTestId('counter-row-address-edit'));
  fireEvent.click(screen.getByTestId('address-partial-edit'));
}
describe('住所の修正カード（大王 10-16 草稿 v2）: 開くと郵便番号から、部分訂正（09-30）は副の口に残す', () => {
  it('🔴 修正を開くと確認頁の上にカードが出て、郵便番号の選択器から始まる（確認頁は消えない）', () => {
    const changed = vi.fn();
    render(<ProfileFace {...base} sessionId="receipt-A" address={original} onChangeAddress={changed} />);
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    expect(screen.getByTestId('counter-address-card')).toBeTruthy();
    expect(screen.getByTestId('address-picker')).toBeTruthy();
    expect(picker.props?.initial).toEqual({});
    expect(screen.getByTestId('counter-profile-screen')).toBeTruthy();
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe(original);
    expect(changed).not.toHaveBeenCalled();
  });
  it('空の住所では部分訂正の口を出さない（直すものが無い）', () => {
    render(<ProfileFace {...base} sessionId="receipt-A" address="" onChangeAddress={vi.fn()} />);
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    expect(screen.getByTestId('address-picker')).toBeTruthy();
    expect(screen.queryByTestId('address-partial-edit')).toBeNull();
  });
  it('選択器の「閉じる」は何も変えずにカードを消す', () => {
    const changed = vi.fn();
    render(<ProfileFace {...base} sessionId="receipt-A" address={original} onChangeAddress={changed} />);
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    const oldDone = picker.props?.onDone;
    fireEvent.click(screen.getByTestId('address-picker-cancel'));
    expect(screen.queryByTestId('counter-address-card')).toBeNull();
    oldDone?.('閉じた後の遅い選択');
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe(original);
  });
  it('原住所を白い読みやすい編集欄へそのまま入れ、初期表示で採用しない', () => {
    const { changed } = visit();
    const input = screen.getByTestId('counter-address-edit-input') as HTMLTextAreaElement;
    expect(input.value).toBe(original);
    expect(input.style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(input.style.webkitTextFillColor).toBe('rgb(15, 23, 42)');
    expect(screen.queryByTestId('address-picker')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });
  it('局部訂正だけを明示採用して確認頁へ戻す', () => {
    const { changed } = visit();
    const corrected = original.replace('建物Ａ', '建物Ｂ');
    fireEvent.change(screen.getByTestId('counter-address-edit-input'), { target: { value: corrected } });
    expect(changed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-edit-save'));
    expect(changed).toHaveBeenCalledExactlyOnceWith(corrected);
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe(corrected);
  });
  it('不改・戻るなら草稿を採用しない', () => {
    const { changed } = visit();
    fireEvent.change(screen.getByTestId('counter-address-edit-input'), { target: { value: '未採用の訂正' } });
    fireEvent.click(screen.getByTestId('counter-edit-cancel'));
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe(original);
  });
  it('部分訂正から新しい住所の選択器へ戻れ、そこで閉じれば何も採用しない', () => {
    const { changed } = visit();
    fireEvent.change(screen.getByTestId('counter-address-edit-input'), { target: { value: '手直しの草稿' } });
    fireEvent.click(screen.getByTestId('counter-address-choose-new'));
    expect(picker.props?.initial).toEqual({});
    const oldDone = picker.props?.onDone;
    fireEvent.click(screen.getByTestId('address-picker-cancel'));
    oldDone?.('取消済みの選択結果');
    expect(screen.queryByTestId('counter-address-card')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe(original);
  });
  it('選択途中では書き換えず、選択器の完了を明示採用として確認頁へ戻す', () => {
    const { changed } = visit();
    fireEvent.click(screen.getByTestId('counter-address-choose-new'));
    expect(screen.getByTestId('counter-address-card')).toBeTruthy();
    expect(changed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('address-picker-save'));
    expect(changed).toHaveBeenCalledExactlyOnceWith('合成県別市3-4');
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe('合成県別市3-4');
  });
  it('空白だけは採用不可', () => {
    const { changed } = visit();
    fireEvent.change(screen.getByTestId('counter-address-edit-input'), { target: { value: '　 ' } });
    expect(screen.getByTestId('counter-edit-save')).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByTestId('counter-edit-save'));
    expect(changed).not.toHaveBeenCalled();
  });
  it('同じ受付のprop更新で既存の編集草稿を上書きしない', () => {
    const changed = vi.fn();
    const { rerender } = render(<ProfileFace {...base} sessionId="receipt-A" address={original} onChangeAddress={changed} />);
    openPartial();
    fireEvent.change(screen.getByTestId('counter-address-edit-input'), { target: { value: '手直しの草稿' } });
    rerender(<ProfileFace {...base} sessionId="receipt-A" address="後から届いた住所" onChangeAddress={changed} />);
    expect(screen.getByTestId('counter-address-edit-input')).toHaveProperty('value', '手直しの草稿');
    fireEvent.click(screen.getByTestId('counter-edit-cancel'));
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe('後から届いた住所');
  });
  it.each([false, true])('新受付では草稿とselectorを閉じ、旧選択callbackも採用しない picker=%s', openPicker => {
    const changed = vi.fn();
    const { rerender } = render(<ProfileFace {...base} sessionId="receipt-A" address={original} onChangeAddress={changed} />);
    openPartial();
    fireEvent.change(screen.getByTestId('counter-address-edit-input'), { target: { value: '前の客の草稿' } });
    if (openPicker) fireEvent.click(screen.getByTestId('counter-address-choose-new'));
    const oldDone = picker.props?.onDone;
    rerender(<ProfileFace {...base} sessionId="receipt-B" address="次の客の住所" onChangeAddress={changed} />);
    expect(screen.queryByTestId('counter-address-edit-input')).toBeNull();
    expect(screen.queryByTestId('address-picker')).toBeNull();
    oldDone?.('旧住所の遅い応答');
    expect(changed).not.toHaveBeenCalled();
    openPartial();
    expect(screen.getByTestId('counter-address-edit-input')).toHaveProperty('value', '次の客の住所');
  });
});

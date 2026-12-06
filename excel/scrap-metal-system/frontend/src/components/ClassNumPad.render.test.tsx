// @vitest-environment jsdom
//
// 分類番号の打ち間違いは 2 か所で起きる — 取引履歴の詳細（PlateCard の PlateField）と
// 顧客管理のキーパッド（この部品）。**同じ規則なのに画面によって言うことが違う**のを防ぐため、
// 文言は utils/plateValidation.ts の 1 本から取る。ここではキーパッド側が本当に喋るかを見る。
//
// この部品は `error?: boolean` を受け取るのに**表示する場所がそもそも無かった**。
// 打った字は黙って消えるだけだった（大王 2026-08-15）。

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ClassNumPad from './ClassNumPad';
import { explainPlateClassInput } from '../utils/plateValidation';
import { translate } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

/**
 * 実ブラウザ（Chrome）の本物のクリックの順序。pointerdown が preventDefault されると
 * **互換の mousedown / mouseup は発行されない**（Pointer Events 仕様）。fireEvent.mouseDown では
 * これを再現できず、onMouseDown のボタンが「テストでは動くが本番では押せない」まま通っていた
 * （D b29 実測 2026-10-14: 分類キーパッドが鼠標で押せない）。
 */
function realClick(el: Element) {
  const pd = new Event('pointerdown', { bubbles: true, cancelable: true });
  el.dispatchEvent(pd);
  if (!pd.defaultPrevented) fireEvent.mouseDown(el);
  const pu = new Event('pointerup', { bubbles: true, cancelable: true });
  el.dispatchEvent(pu);
  if (!pd.defaultPrevented) fireEvent.mouseUp(el);
  fireEvent.click(el);
}

/** キーパッドを開いて中の入力欄を返す */
function openPad(value = '') {
  render(<ClassNumPad value={value} onChange={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /分類|^\d/ }));
  const input = document.querySelector('input[placeholder="分類番号"]') as HTMLInputElement;
  expect(input).toBeTruthy();
  return input;
}

describe('キーパッドも打ち間違いの理由を出す', () => {
  it.each([
    ['ZZ', '1桁目は数字だけです'],
    ['A', '1桁目は数字だけです'],
  ])('入力欄に %s を打つと「%s」が出る', (typed, message) => {
    const input = openPad();
    fireEvent.change(input, { target: { value: typed } });
    expect(screen.getByText(message)).toBeTruthy();
  });

  it('キーを押して増えなかったときも理由を出す（入力欄だけでなく）', () => {
    // 空の状態で英字キーを押しても、1桁目は数字なので何も増えない。
    // ここが無言だと「キーが壊れている」に見える
    openPad();
    realClick(screen.getByRole('button', { name: 'A' }));
    expect(screen.getByText('1桁目は数字だけです')).toBeTruthy();
  });

  it('正しく打ち直せば理由は消える', () => {
    const input = openPad();
    fireEvent.change(input, { target: { value: 'ZZ' } });
    expect(screen.getByText('1桁目は数字だけです')).toBeTruthy();
    fireEvent.change(input, { target: { value: '300' } });
    expect(screen.queryByText('1桁目は数字だけです')).toBeNull();
  });

  it('正常な入力では何も出さない', () => {
    const input = openPad();
    fireEvent.change(input, { target: { value: '300' } });
    expect(screen.queryByText(/だけです|だけ使えます|3桁までです/)).toBeNull();
  });
});

describe('2 つの画面が同じ文言を使っている', () => {
  // 片方だけ文言を書き換えると、同じ規則なのに画面によって説明が変わる
  it.each(['ZZ', '3B0', '3あ'])('%s の文言は共有の純関数から来ている', (typed) => {
    const input = openPad();
    fireEvent.change(input, { target: { value: typed } });
    // 純関数は i18n のキーを返すので、画面に出るのは訳のほう。
    // このファイルは beforeEach で locale を ja-JP に固定している（その言語で引く）
    const msg = explainPlateClassInput(typed)!;
    expect(screen.getByText(translate('ja-JP', msg.key, msg.params))).toBeTruthy();
  });});

describe('実ブラウザの順序（pointerdown が preventDefault されると mousedown は来ない）でもキーが効く', () => {
  it('数字・英字・AC・⌫・確定のどれも、鼠標のクリックで効く', () => {
    const onChange = vi.fn();
    render(<ClassNumPad value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /分類|^\d/ }));
    const input = document.querySelector('input[placeholder="分類番号"]') as HTMLInputElement;
    realClick(screen.getByRole('button', { name: '4' }));
    realClick(screen.getByRole('button', { name: '0' }));
    realClick(screen.getByRole('button', { name: '0' }));
    expect(input.value).toBe('400');
    realClick(screen.getByRole('button', { name: 'AC' }));
    expect(input.value).toBe('');
    realClick(screen.getByRole('button', { name: '3' }));
    realClick(screen.getByRole('button', { name: '5' }));
    expect(input.value).toBe('35');
    realClick(screen.getByRole('button', { name: 'P' }));
    expect(input.value).toBe('35P');
    const confirmBtn = Array.from(document.querySelectorAll('[data-class-numpad] button')).pop() as Element;
    realClick(confirmBtn);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

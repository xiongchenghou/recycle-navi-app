// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import OperatorTranscribeDialog from './OperatorTranscribeDialog';
import type { OperatorInputState } from '../../utils/counterOperatorTranscribe';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

const fresh: OperatorInputState = { active: true, transcribed: false };
const open = (state: OperatorInputState = fresh, onSubmit = vi.fn(async () => {})) => {
  const onClose = vi.fn();
  render(<OperatorTranscribeDialog state={state} onSubmit={onSubmit} onClose={onClose} />);
  return { onSubmit, onClose };
};
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(`counter-operator-input-${id}`), { target: { value } });
const fill = () => { type('name', '合成 次郎'); type('address', '合成県合成市1-2-3'); type('phone', '09000000001'); type('age', '41'); };

describe('「代理入力」の窓', () => {
  it('4 欄・区分 2 つ・送る釦が並び、押す前に「証明書の確認済みではない・自筆でもない」を言う', () => {
    open();
    for (const id of ['name', 'address', 'phone', 'age']) expect(screen.getByTestId(`counter-operator-input-${id}`)).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    const legal = screen.getByTestId('counter-operator-input-legal').textContent ?? '';
    expect(legal).toContain('証明書の提示なし');
    expect(legal).toContain('自筆でもありません');
  });

  it('空のまま送ろうとすると 4 欄すべてに理由が出て、何も送らない', async () => {
    const { onSubmit } = open();
    fireEvent.click(screen.getByTestId('counter-operator-input-send'));
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(4));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('埋めて送れば整形した body を 1 回だけ渡す（電話はハイフン入り）', async () => {
    const { onSubmit } = open();
    fill();
    fireEvent.click(screen.getByTestId('counter-operator-input-send'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({ name: '合成 次郎', address: '合成県合成市1-2-3', phone: '090-0000-0001', age: '41', registrationKind: 'INDIVIDUAL' });
  });

  it('個人事業主へ切り替えると区分が body に載る', async () => {
    const { onSubmit } = open();
    fill();
    fireEvent.click(screen.getByLabelText('個人事業主'));
    fireEvent.click(screen.getByTestId('counter-operator-input-send'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ registrationKind: 'SOLE_PROPRIETOR' }));
  });

  it('送信済みの受付は前回の値を初期値にし、「送信済み」を言う', () => {
    open({
      active: true, transcribed: true, operatorName: '合成担当者',
      form: { name: '合成 次郎', address: '合成県', phone: '090-0000-0001', age: '41', registrationKind: 'SOLE_PROPRIETOR' },
    });
    expect((screen.getByTestId('counter-operator-input-name') as HTMLInputElement).value).toBe('合成 次郎');
    expect(screen.getByTestId('counter-operator-input-sent')).toBeTruthy();
    expect((screen.getByLabelText('個人事業主') as HTMLInputElement).checked).toBe(true);
  });

  it('閉じるは onClose だけ呼ぶ（何も送らない）', () => {
    const { onSubmit, onClose } = open();
    fireEvent.click(screen.getAllByText('閉じる')[0]);
    expect(onClose).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('三語に訳してある（日本語以外でも法的な言い方が出る）', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    open();
    expect(screen.getByTestId('counter-operator-input-legal').textContent).toContain('未出示证件');
    cleanup();
    useLayoutStore.setState({ locale: 'en-US' });
    open();
    expect(screen.getByTestId('counter-operator-input-legal').textContent).toContain('no ID presented');
  });
});

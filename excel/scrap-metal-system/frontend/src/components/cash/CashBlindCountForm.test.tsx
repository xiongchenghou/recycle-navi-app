// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import CashBlindCountForm from './CashBlindCountForm';
import { useLayoutStore } from '../../stores/useLayoutStore';

afterEach(cleanup);
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

describe('CashBlindCountForm', () => {
  it('starts with exactly nine blank denominations and never renders 2,000 yen', () => {
    render(<CashBlindCountForm accountName="買取現金箱（現物箱A）" onSubmit={vi.fn()} />);

    expect(screen.getAllByRole('textbox')).toHaveLength(9);
    expect(screen.queryByLabelText('2千円札の枚数')).toBeNull();
    expect(screen.getByLabelText('1万円札の枚数').getAttribute('placeholder')).toBe('未入力');
    expect((screen.getByLabelText('1万円札の枚数') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/期待|差額|前回/)).toBeNull();
  });

  it('keeps blank distinct from an explicit zero and enables only after all nine fields', () => {
    render(<CashBlindCountForm accountName="買取現金箱（現物箱A）" onSubmit={vi.fn()} />);

    const submit = screen.getByRole('button', { name: '9金種を入力してください' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const inputs = screen.getAllByRole('textbox') as HTMLInputElement[];
    inputs.forEach((input) => fireEvent.change(input, { target: { value: '0' } }));

    expect(inputs.every((input) => input.value === '0')).toBe(true);
    expect(screen.getByRole('button', { name: '点検結果を送信' })).toBeTruthy();
    expect(screen.getByText('¥0')).toBeTruthy();
  });

  it('submits only the operator-entered denomination vector', () => {
    const onSubmit = vi.fn();
    render(<CashBlindCountForm accountName="小口現金箱（現物箱B）" onSubmit={onSubmit} />);

    const quantities = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    screen.getAllByRole('textbox').forEach((input, index) => {
      fireEvent.change(input, { target: { value: quantities[index] } });
    });
    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));

    expect(onSubmit).toHaveBeenCalledWith({
      yen10000: 1,
      yen5000: 2,
      yen1000: 3,
      yen500: 4,
      yen100: 5,
      yen50: 6,
      yen10: 7,
      yen5: 8,
      yen1: 9,
    });
  });

  it('uses touch-sized fields and does not accept signs or decimals', () => {
    render(<CashBlindCountForm accountName="買取現金箱（現物箱A）" onSubmit={vi.fn()} />);

    const input = screen.getByLabelText('1万円札の枚数') as HTMLInputElement;
    expect(input.className).toContain('min-h-12');
    fireEvent.change(input, { target: { value: '-1' } });
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { value: '1.5' } });
    expect(input.value).toBe('');
  });

  it('locks the denomination vector independently from cancel and submit controls', () => {
    const onCancel = vi.fn();
    render(
      <CashBlindCountForm
        accountName="買取現金箱（現物箱A）"
        locked
        submitDisabled
        cancelDisabled
        onCancel={onCancel}
        onSubmit={vi.fn()}
      />
    );

    expect(screen.getAllByRole('textbox').every((input) => (input as HTMLInputElement).disabled)).toBe(true);
    expect((screen.getByRole('button', { name: 'やめる' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '9金種を入力してください' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

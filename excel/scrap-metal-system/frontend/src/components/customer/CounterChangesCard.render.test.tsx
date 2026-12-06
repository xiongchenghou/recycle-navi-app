// @vitest-environment jsdom
//
// 変更カード（BOARD #43）の描画。何を載せるかは utils/counterChanges.test.ts が固定している。
// ここで見るのは「前後と行方が読めるか・押すまで消えないか・行が無ければ何も描かないか」だけ。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import CounterChangesCard from './CounterChangesCard';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

describe('CounterChangesCard', () => {
  it('compact details are an overlay; viewing or closing does not acknowledge the changes', () => {
    const dismiss = vi.fn();
    render(<CounterChangesCard compact onDismiss={dismiss} rows={[
      { field: 'name', before: '架空 太朗', after: '架空 太郎', outcome: 'fromIdOnSave' },
    ]} />);
    expect(screen.queryByTestId('counter-change-name')).toBeNull();
    const trigger = screen.getByRole('button', { name: '受付で 1 件の変更' });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '受付で 1 件の変更' });
    expect(within(dialog).getByText('架空 太郎')).toBeTruthy();
    expect(within(dialog).getByText('保存で証明書の内容に更新')).toBeTruthy();
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(trigger); fireEvent.click(screen.getByTestId('counter-changes-ok'));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
  it('行が無ければ何も描かない', () => {
    const { container } = render(<CounterChangesCard rows={[]} onDismiss={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('前後と主档の行方を 1 行ずつ出す。空の前は「未登録」', () => {
    render(<CounterChangesCard onDismiss={() => {}} rows={[
      { field: 'phone', before: '', after: '090-1234-5678', outcome: 'filled' },
      { field: 'address', before: '神奈川県架空市1-2-3', after: '神奈川県架空市4-5-6', outcome: 'slipOnly' },
    ]} />);
    expect(screen.getByText('受付で 2 件の変更')).toBeTruthy();
    const phone = within(screen.getByTestId('counter-change-phone'));
    expect(phone.getByText('未登録')).toBeTruthy();
    expect(phone.getByText('090-1234-5678')).toBeTruthy();
    expect(phone.getByText('登録しました')).toBeTruthy();
    const address = within(screen.getByTestId('counter-change-address'));
    expect(address.getByText('神奈川県架空市1-2-3')).toBeTruthy();
    expect(address.getByText('この伝票の記録にだけ載ります')).toBeTruthy();
  });

  it('「確認した」で閉じる（自然には消えない —— 閉じるのは呼び出し側の onDismiss だけ）', () => {
    const onDismiss = vi.fn();
    render(<CounterChangesCard onDismiss={onDismiss} rows={[
      { field: 'name', before: '架空 太朗', after: '架空 太郎', outcome: 'kept' },
    ]} />);
    expect(screen.getByText('変更していません')).toBeTruthy();
    fireEvent.click(screen.getByTestId('counter-changes-ok'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

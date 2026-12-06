// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { CashPrimaryTask } from '../../types/cashControl';
import CashNextTaskPanel from './CashNextTaskPanel';
import { useLayoutStore } from '../../stores/useLayoutStore';

const task: CashPrimaryTask = {
  type: 'START_COUNT',
  label: '買取現金箱（現物箱A）を点検してください',
  explanation: '注文現金の引渡しが完了しました。空欄から数えてください。',
  target: { kind: 'ACCOUNT', accountCode: 'PURCHASE_DRAWER' },
  urgency: 'ACTION_REQUIRED',
  primaryAction: 'START_COUNT',
};

afterEach(cleanup);
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

describe('CashNextTaskPanel', () => {
  it('renders the one server-authored task instead of deriving copy from account state', () => {
    render(<CashNextTaskPanel task={task} />);

    expect(screen.getByRole('heading', { name: task.label })).toBeTruthy();
    expect(screen.getByText(task.explanation)).toBeTruthy();
    expect(screen.getByText('対象：買取現金箱')).toBeTruthy();
  });

  it('uses only the server primaryAction and keeps the action target at least 48px', () => {
    const onAction = vi.fn();
    render(<CashNextTaskPanel task={task} onAction={onAction} />);

    const button = screen.getByRole('button', { name: '点検を開始' });
    expect(button.className).toContain('min-h-12');
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledWith('START_COUNT', task.target);
  });

  it('keeps an unavailable server action visible but disabled with a reason', () => {
    render(
      <CashNextTaskPanel
        task={task}
        unavailableReason="最新情報を確認できません。"
      />,
    );

    const button = screen.getByRole('button', { name: '点検を開始' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('最新情報を確認できません。')).toBeTruthy();
  });

  it('links a server action to its existing business page instead of silently removing it', () => {
    render(
      <MemoryRouter>
        <CashNextTaskPanel
          task={{ ...task, primaryAction: 'RECORD_PETTY_EXPENSE' }}
          actionHref="/petty-cash"
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: '小口経費を記録' }).getAttribute('href'))
      .toBe('/petty-cash');
  });

  it('does not infer a button from the task type when primaryAction is absent', () => {
    render(<CashNextTaskPanel task={{ ...task, primaryAction: undefined }} onAction={vi.fn()} />);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('labels an informational no-action result as status instead of inventing one pending task', () => {
    render(
      <CashNextTaskPanel
        task={{
          ...task,
          type: 'CLOSED',
          label: '本日の現金締めは完了しました',
          explanation: '二つの現物箱の締めが完了しました。',
          urgency: 'INFORMATIONAL',
          primaryAction: undefined,
        }}
      />,
    );

    expect(screen.getByText('本日の状況')).toBeTruthy();
    expect(screen.queryByText('いま行うこと・1件')).toBeNull();
  });

  it('shows a server blocking reason and never adds an amount', () => {
    render(
      <CashNextTaskPanel
        task={{
          ...task,
          type: 'BLOCKED',
          urgency: 'BLOCKING',
          primaryAction: undefined,
          blockingReason: '未処理の引継ぎがあるため、点検を開始できません。',
        }}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('未処理の引継ぎ');
    expect(screen.queryByText(/¥/)).toBeNull();
  });
});

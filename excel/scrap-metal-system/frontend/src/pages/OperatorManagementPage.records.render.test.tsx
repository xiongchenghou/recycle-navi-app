// @vitest-environment jsdom
//
// 詳細の「この人の記録」→「ログイン記録を見る／変更の記録をすべて見る」は、その人だけを見せる（裁定 305〔仮番〕・D 稿 ②）。
// 2026-11-21 の実ブラウザ点検で、押すと全員の記録が出ていた（タブは人を受け取れるのに、頁が渡していなかった）。
// 上の札を直接押したら全員へ戻る。
// 抽屉を開いたまま別の人へ移ったら、詳細は作り直す（前の人の状態を次の人の ID で保存しない・PR #1800 Codex P1）。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OperatorManagementPage from './OperatorManagementPage';
import { operatorAdminApi } from '../api/operators';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../api/operators', () => ({
  operatorAdminApi: { list: vi.fn(), listLoginLocks: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// 詳細の中身は別の試験が守る。ここは「記録へ跳ぶ」釦だけ
vi.mock('../components/OperatorDetailPanel', async () => {
  const { useState } = await import('react');
  function PanelStub({ operatorId, onViewRecords }: { operatorId: number; onViewRecords?: (t: 'logins' | 'changes') => void }) {
    // 最初に描いた人を覚える＝作り直されなければ前の人のまま残る
    const [firstId] = useState(operatorId);
    return (
      <div>
        <span data-testid="stub-panel-first">{firstId}</span>
        <button type="button" onClick={() => onViewRecords?.('logins')}>to-logins</button>
        <button type="button" onClick={() => onViewRecords?.('changes')}>to-changes</button>
      </div>
    );
  }
  return { default: PanelStub };
});
vi.mock('../components/operators/OperatorRecordTabs', () => ({
  LoginRecordsTab: ({ operator, onClearOperator }: { operator?: { id: number; name: string } | null; onClearOperator?: () => void }) => (
    <div data-testid="stub-logins">
      {operator ? `person:${operator.id}` : 'everyone'}
      {operator && <button type="button" onClick={onClearOperator}>clear</button>}
    </div>
  ),
  ChangeRecordsTab: ({ operator, onClearOperator }: { operator?: { id: number; name: string } | null; onClearOperator?: () => void }) => (
    <div data-testid="stub-changes">
      {operator ? `person:${operator.id}` : 'everyone'}
      {operator && <button type="button" onClick={onClearOperator}>clear</button>}
    </div>
  ),
}));

const ops = [
  { id: 5, name: '試験 花子', loginCode: 'test-hanako', role: 'OPERATOR', active: true, lastLoginAt: null },
  { id: 6, name: '試験 次郎', loginCode: null, role: 'OPERATOR', active: true, lastLoginAt: null },
];

beforeEach(() => {
  vi.mocked(operatorAdminApi.list).mockResolvedValue({ data: ops } as never);
  vi.mocked(operatorAdminApi.listLoginLocks).mockResolvedValue({ data: [] } as never);
  useAuthStore.setState({ operatorId: 99, role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const openDrawer = async (id: number) => {
  render(<MemoryRouter><OperatorManagementPage /></MemoryRouter>);
  fireEvent.click(await screen.findByTestId(`operator-open-${id}`));
};

describe('この人の記録 → 記録の札', () => {
  it('ログイン記録: その人だけ。✕ で全員へ', async () => {
    await openDrawer(5);
    fireEvent.click(screen.getByText('to-logins'));
    expect(screen.getByTestId('stub-logins').textContent).toContain('person:5');
    fireEvent.click(screen.getByText('clear'));
    expect(screen.getByTestId('stub-logins').textContent).toContain('everyone');
  });

  it('変更の記録: その人だけを ID で（ログイン ID の文字で探さない）。✕ で全員へ', async () => {
    await openDrawer(6);
    fireEvent.click(screen.getByText('to-changes'));
    expect(screen.getByTestId('stub-changes').textContent).toContain('person:6');
    fireEvent.click(screen.getByText('clear'));
    expect(screen.getByTestId('stub-changes').textContent).toContain('everyone');
  });

  it('抽屉を開いたまま別の人へ移ったら、詳細を作り直す', async () => {
    await openDrawer(5);
    expect(screen.getByTestId('stub-panel-first').textContent).toBe('5');
    fireEvent.click(screen.getByTestId('operator-open-6'));
    expect(screen.getByTestId('stub-panel-first').textContent).toBe('6');
  });

  it('上の札を直接押したら全員の記録', async () => {
    await openDrawer(5);
    fireEvent.click(screen.getByText('to-logins'));
    fireEvent.click(screen.getByRole('radio', { name: /変更の記録/ }));
    expect(screen.getByTestId('stub-changes').textContent).toBe('everyone');
    fireEvent.click(screen.getByRole('radio', { name: /ログイン記録/ }));
    expect(screen.getByTestId('stub-logins').textContent).toContain('everyone');
  });
});

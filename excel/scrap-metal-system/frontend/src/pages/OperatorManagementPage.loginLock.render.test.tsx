// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import OperatorManagementPage from './OperatorManagementPage';
import { operatorAdminApi } from '../api/operators';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

let mobile = false;
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => mobile }));
vi.mock('../api/operators', () => ({
  operatorAdminApi: {
    list: vi.fn(), create: vi.fn(), changeRole: vi.fn(), changeActive: vi.fn(), resetPassword: vi.fn(),
    listLoginLocks: vi.fn(), unlockLogin: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ops = [
  { id: 1, name: '田中', loginCode: 'tanaka', role: 'OPERATOR', active: true, lastLoginAt: null },
  { id: 2, name: '鈴木', loginCode: 'suzuki', role: 'OPERATOR', active: true, lastLoginAt: null },
  { id: 3, name: '佐藤', loginCode: 'sato', role: 'OPERATOR', active: true, lastLoginAt: null },
];
/** 後端は JST の壁時計で返す */
const jst = (offsetMs: number) => new Date(Date.now() + 9 * 3600_000 + offsetMs).toISOString().slice(0, 19);

beforeEach(() => {
  vi.mocked(operatorAdminApi.list).mockResolvedValue({ data: ops } as never);
  vi.mocked(operatorAdminApi.listLoginLocks).mockResolvedValue({ data: [
    { operatorId: 1, lockedUntil: jst(10 * 60_000) },
    { operatorId: 3, lockedUntil: jst(-60_000) }, // もう解けている
  ] } as never);
  useAuthStore.setState({ operatorId: 99, role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); mobile = false; });

describe.each([['PC', false], ['手機', true]] as const)('%s: ログインロックの解除（大王 2026-11-16「全按推荐」②）', (_label, isMobile) => {
  beforeEach(() => { mobile = isMobile; });

  it('締め出し中の人にだけ札が出て、押すと解いて札が消える', async () => {
    vi.mocked(operatorAdminApi.unlockLogin).mockResolvedValue({ data: { id: 1, unlocked: true } } as never);
    render(<MemoryRouter><OperatorManagementPage /></MemoryRouter>);
    const btn = await screen.findByTestId('operator-login-unlock-1');
    expect(btn.textContent).toContain('ロック解除');
    expect(btn.getAttribute('title')).toMatch(/^ログインロック中（\d\d:\d\d まで）$/);
    expect(screen.queryByTestId('operator-login-unlock-2')).toBeNull();
    expect(screen.queryByTestId('operator-login-unlock-3')).toBeNull();
    fireEvent.click(btn);
    await waitFor(() => expect(screen.queryByTestId('operator-login-unlock-1')).toBeNull());
    expect(operatorAdminApi.unlockLogin).toHaveBeenCalledWith(1);
    expect(toast.success).toHaveBeenCalledWith('田中 さんのログインロックを解除しました');
  });
});

it('締め出しの一覧が読めなくても操作員の一覧は出す', async () => {
  vi.mocked(operatorAdminApi.listLoginLocks).mockRejectedValue(new Error('404'));
  render(<MemoryRouter><OperatorManagementPage /></MemoryRouter>);
  expect(await screen.findByText('田中')).toBeTruthy();
  expect(screen.queryByTestId('operator-login-unlock-1')).toBeNull();
  expect(toast.error).not.toHaveBeenCalled();
});

it('解除に失敗したら言い、札は残す', async () => {
  vi.mocked(operatorAdminApi.unlockLogin).mockRejectedValue(new Error('x'));
  render(<MemoryRouter><OperatorManagementPage /></MemoryRouter>);
  fireEvent.click(await screen.findByTestId('operator-login-unlock-1'));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(screen.getByTestId('operator-login-unlock-1')).toBeTruthy();
});

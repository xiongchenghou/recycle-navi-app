// @vitest-environment jsdom
//
// 操作員管理の ⋯ 菜单と確認框（裁定 305〔仮番〕・D 稿 ①③）。
// 押せない物を並べない／特別アカウントは理由だけ／失敗したら閉じずに「前のまま」／自分のログアウトは本機の鍵を差し替える。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import OperatorActionMenu from './OperatorActionMenu';
import OperatorConfirmDialog from './OperatorConfirmDialog';
import OperatorDrawer from './OperatorDrawer';
import { MemoryRouter } from 'react-router-dom';
import { operatorAdminApi, type ManagedOperator } from '../../api/operators';
import { useAuthStore } from '../../stores/useAuthStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { resetLayerStack } from '../../utils/layerStack';

vi.mock('../../api/operators', () => ({
  operatorAdminApi: {
    changeActive: vi.fn(), changeRole: vi.fn(), resetPassword: vi.fn(), logoutEverywhere: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const base: ManagedOperator = {
  id: 5, name: '試験 太郎', loginCode: 'test-taro', role: 'OPERATOR', active: true, lastLoginAt: null, todayDevices: 2,
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  resetLayerStack();
  // jsdom は寸法 0 を返す → 浮き層が「錨が画面外へ出た」と思って閉じる。画面の中に置く
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 100, y: 100, left: 100, top: 100, right: 132, bottom: 132, width: 32, height: 32, toJSON: () => ({}),
  } as DOMRect);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

const openMenu = (op: ManagedOperator, myId: number | null, onAction = vi.fn()) => {
  render(<OperatorActionMenu op={op} myId={myId} onAction={onAction} />);
  fireEvent.click(screen.getByTestId(`operator-menu-${op.id}`));
  return onAction;
};
const items = () => screen.queryAllByRole('menuitem', { hidden: true }).map(el => el.getAttribute('data-testid'));

describe('⋯ 菜单', () => {
  it('ほかの人: 詳細・役割・パスワード・ログアウト・停止（停止は区切りの下）', () => {
    const onAction = openMenu(base, 1);
    expect(items()).toEqual([
      'operator-menu-item-open', 'operator-menu-item-role', 'operator-menu-item-password',
      'operator-menu-item-logout', 'operator-menu-item-deactivate',
    ]);
    expect(screen.getByRole('separator', { hidden: true })).toBeTruthy();
    fireEvent.click(screen.getByTestId('operator-menu-item-deactivate'));
    expect(onAction).toHaveBeenCalledWith('deactivate');
  });

  it('停止中の人: 停止の代わりに再開', () => {
    openMenu({ ...base, active: false }, 1);
    expect(items()).toContain('operator-menu-item-reactivate');
    expect(items()).not.toContain('operator-menu-item-deactivate');
  });

  it('自分: 自分のパスワード・ほかの端末だけ。役割・停止は出さない', () => {
    openMenu(base, base.id);
    expect(items()).toEqual(['operator-menu-item-open', 'operator-menu-item-ownPassword', 'operator-menu-item-logoutOthers']);
  });

  it('特別アカウントを別の人が開く: 詳細だけ＋理由の一行（灰色の釦を並べない）', () => {
    openMenu({ ...base, role: 'ADMIN', emergencyLock: true }, 1);
    expect(items()).toEqual(['operator-menu-item-open']);
    expect(screen.getByTestId('operator-menu-reason').textContent).toContain('乗っ取り防止');
    expect(screen.queryByRole('separator', { hidden: true })).toBeNull();
  });
});

describe('確認框', () => {
  it('影響の一行に今日の端末の数を出す', () => {
    render(<OperatorConfirmDialog kind="deactivate" op={base} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByTestId('operator-confirm-impact').textContent).toContain('2');
  });

  it('失敗したら閉じず、赤字で「まだ使える状態」と言う', async () => {
    vi.mocked(operatorAdminApi.changeActive).mockRejectedValue(new Error('network'));
    const onClose = vi.fn();
    const onDone = vi.fn();
    render(<OperatorConfirmDialog kind="deactivate" op={base} onClose={onClose} onDone={onDone} />);
    fireEvent.click(screen.getByTestId('operator-confirm-run'));
    const err = await screen.findByTestId('operator-confirm-error');
    expect(err.textContent).toContain('まだ使える状態です');
    expect(onClose).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(operatorAdminApi.changeActive).toHaveBeenCalledWith(5, false);
  });

  it('通ったら読み直して閉じる', async () => {
    vi.mocked(operatorAdminApi.changeActive).mockResolvedValue({} as never);
    const onClose = vi.fn();
    const onDone = vi.fn();
    render(<OperatorConfirmDialog kind="reactivate" op={{ ...base, active: false }} onClose={onClose} onDone={onDone} />);
    fireEvent.click(screen.getByTestId('operator-confirm-run'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onDone).toHaveBeenCalled();
    expect(operatorAdminApi.changeActive).toHaveBeenCalledWith(5, true);
  });

  it('役割: 詳細の二択で押した側が初めから選ばれ、そのまま送る', async () => {
    vi.mocked(operatorAdminApi.changeRole).mockResolvedValue({} as never);
    // 退役ロールの既定は「操作員」側。押した側（管理者）が勝つこと
    render(<OperatorConfirmDialog kind="role" op={{ ...base, role: 'VIEWER' as never }} initialRole="ADMIN" onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.click(screen.getByTestId('operator-confirm-run'));
    await waitFor(() => expect(operatorAdminApi.changeRole).toHaveBeenCalledWith(5, 'ADMIN'));
  });

  it('パスワード: 6 字未満は送らずその場で言う', () => {
    render(<OperatorConfirmDialog kind="password" op={base} onClose={vi.fn()} onDone={vi.fn()} />);
    const field = screen.getAllByTestId('operator-confirm-password').find(el => el.tagName === 'INPUT')!;
    fireEvent.change(field, { target: { value: 'abc' } });
    fireEvent.click(screen.getByTestId('operator-confirm-run'));
    expect(screen.getByTestId('operator-confirm-error')).toBeTruthy();
    expect(operatorAdminApi.resetPassword).not.toHaveBeenCalled();
  });

  it('ほかの端末をログアウト: 返ってきた本機の鍵へ差し替える（本機は落ちない）', async () => {
    const replaceToken = vi.fn();
    useAuthStore.setState({ replaceToken } as never);
    vi.mocked(operatorAdminApi.logoutEverywhere).mockResolvedValue({ data: { id: 5, self: true, token: 'new-token' } } as never);
    render(<OperatorConfirmDialog kind="logoutOthers" op={base} onClose={vi.fn()} onDone={vi.fn()} />);
    fireEvent.click(screen.getByTestId('operator-confirm-run'));
    await waitFor(() => expect(replaceToken).toHaveBeenCalledWith('new-token'));
  });
});

describe('抽屉', () => {
  it('触屏の iPad でも底の導線が抽屉の底を覆わない（開いている間は導線を下げる印）', () => {
    for (const mobile of [false, true]) {
      render(<MemoryRouter><OperatorDrawer title="試験 太郎" mobile={mobile} onClose={vi.fn()}><p>x</p></OperatorDrawer></MemoryRouter>);
      expect(screen.getByTestId('operator-drawer').hasAttribute('data-owns-touch-screen')).toBe(true);
      cleanup();
    }
  });
});

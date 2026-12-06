// @vitest-environment jsdom
//
// 「削除を断ったら、その場に停止の出口を置く」ボタンの実際の押下挙動を確かめる。
// 裁定 305〔仮番〕以降、停止は頁の確認框（OperatorConfirmDialog）を通る —— 詳細は onAction で頼むだけで、API を直接叩かない。
//
// ⚠️ この検証は本来デプロイ前に済ませているべきだった。単体テスト（shouldOfferDeactivate）
// と型・lint は通っていたが、「押したら本当に changeActive が呼ばれるか」は一度も確認せず、
// 誤って main へ合流してしまった（journal 追記の副作用で 661b4db を巻き込んだ）。
// ここで塞ぐ。環境を立てて検証するとポートの取り合いで他窓の後端を巻き添えにした実績が
// あるため、描画テストで代替する。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import OperatorDetailPanel from './OperatorDetailPanel';
import { operatorAdminApi } from '../api/operators';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/operators', () => ({
  operatorAdminApi: {
    detail: vi.fn(),
    saveProfile: vi.fn(),
    changeActive: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const detailApi = vi.mocked(operatorAdminApi.detail);
const changeActiveApi = vi.mocked(operatorAdminApi.changeActive);
const STOP_JA = 'このまま停止する';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

/** 削除不可・有効・自分ではない — ボタンが出るべき状態 */
const BLOCKED_DETAIL = {
  id: 1,
  name: '四本松 里佳',
  loginCode: 'rika',
  role: 'OPERATOR',
  active: true,
  lastLoginAt: null,
  createdAt: null,
  profile: { operatorId: 1 },
  stats: { byType: [], monthly: [], totalSlips: 0, matchedByName: '四本松 里佳' },
  deletable: false,
  deleteBlockers: [{ kind: 'SLIPS', label: '伝票', count: 3 }],
  isSelf: false,
};

describe('OperatorDetailPanel: 削除不可のときの「停止する」ボタン', () => {
  it('押すと onAction({ kind: deactivate }) を頼み、API は直接叩かない（確認框を飛ばさない）', async () => {
    detailApi.mockResolvedValue({ data: BLOCKED_DETAIL } as never);
    const onAction = vi.fn();

    render(<OperatorDetailPanel operatorId={1} onAction={onAction} onDeleted={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: STOP_JA }));

    expect(onAction).toHaveBeenCalledWith({ kind: 'deactivate' });
    expect(changeActiveApi).not.toHaveBeenCalled();
  });

  it('頁の確認框が通って reloadKey が増えると、詳細を取り直す（画面の「状態」を追随させる）', async () => {
    detailApi.mockResolvedValue({ data: BLOCKED_DETAIL } as never);
    const { rerender } = render(<OperatorDetailPanel operatorId={1} reloadKey={0} onAction={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByRole('button', { name: STOP_JA });
    const callsBefore = detailApi.mock.calls.length;

    rerender(<OperatorDetailPanel operatorId={1} reloadKey={1} onAction={vi.fn()} onDeleted={vi.fn()} />);

    await waitFor(() => {
      expect(detailApi.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('自分自身のときはボタンを出さない', async () => {
    detailApi.mockResolvedValue({ data: { ...BLOCKED_DETAIL, isSelf: true } } as never);

    render(<OperatorDetailPanel operatorId={1} onAction={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByText('自分自身の停止・削除はできません。別の管理者から操作してください。');

    expect(screen.queryByRole('button', { name: STOP_JA })).toBeNull();
  });

  it('特別アカウントを別の人が開くと、停止も削除も出さず理由を言う', async () => {
    detailApi.mockResolvedValue({ data: { ...BLOCKED_DETAIL, emergencyLock: true, role: 'ADMIN' } } as never);

    render(<OperatorDetailPanel operatorId={1} myId={2} onAction={vi.fn()} onDeleted={vi.fn()} />);
    expect(await screen.findByTestId('operator-detail-special-locked')).toBeTruthy();

    expect(screen.queryByRole('button', { name: STOP_JA })).toBeNull();
    expect(screen.queryByTestId('operator-detail-stop')).toBeNull();
    expect(screen.queryByTestId('operator-detail-password')).toBeNull();
    expect(screen.queryByTestId('operator-detail-logout')).toBeNull();
    expect(screen.queryByTestId('operator-detail-name')).toBeNull();
  });

  it('特別アカウントは手機の下の固定欄にも停止を出さない', async () => {
    detailApi.mockResolvedValue({ data: { ...BLOCKED_DETAIL, emergencyLock: true, role: 'ADMIN' } } as never);

    render(<OperatorDetailPanel operatorId={1} myId={2} mobile onAction={vi.fn()} onDeleted={vi.fn()} />);
    expect(await screen.findByTestId('operator-detail-special-locked')).toBeTruthy();
    expect(screen.queryByTestId('operator-detail-stop')).toBeNull();
    expect(screen.queryByTestId('operator-detail-mobile-danger')).toBeNull();
  });

  it('削除できる相手にはこの出口を出さない（削除UIが本筋）', async () => {
    detailApi.mockResolvedValue({ data: { ...BLOCKED_DETAIL, deletable: true } } as never);

    render(<OperatorDetailPanel operatorId={1} onAction={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByText('物理削除する');

    expect(screen.queryByRole('button', { name: STOP_JA })).toBeNull();
  });

  it.each([
    ['zh-CN', '直接停用该账号'],
    ['en-US', 'Deactivate this account'],
  ] as const)('%s でも管理操作を識別でき、API由来の業務名は改変しない', async (locale, actionLabel) => {
    useLayoutStore.setState({ locale });
    detailApi.mockResolvedValue({ data: BLOCKED_DETAIL } as never);

    render(<OperatorDetailPanel operatorId={1} onAction={vi.fn()} onDeleted={vi.fn()} />);

    expect(await screen.findByRole('button', { name: actionLabel })).toBeTruthy();
    expect(screen.getByText(/伝票/)).toBeTruthy();
  });
});

describe('締め出しの枠は開いた時に決める（後から出入りして下を動かさない・111）', () => {
  it('開いた時に締め出し中 → 解けても枠は残り「解けました」へ置き換わる', async () => {
    detailApi.mockResolvedValue({ data: BLOCKED_DETAIL } as never);
    const { rerender } = render(<OperatorDetailPanel operatorId={1} lockedUntil="11:40" onUnlock={vi.fn()} onAction={vi.fn()} onDeleted={vi.fn()} />);
    expect((await screen.findByTestId('operator-detail-lock')).textContent).toContain('11:40');
    rerender(<OperatorDetailPanel operatorId={1} lockedUntil={null} onUnlock={vi.fn()} onAction={vi.fn()} onDeleted={vi.fn()} />);
    expect(screen.getByTestId('operator-detail-lock').textContent).toContain('解けました');
  });

  it('開いた時に締め出されていなければ、後から締め出されても枠を差し込まない', async () => {
    detailApi.mockResolvedValue({ data: BLOCKED_DETAIL } as never);
    const { rerender } = render(<OperatorDetailPanel operatorId={1} lockedUntil={null} onAction={vi.fn()} onDeleted={vi.fn()} />);
    await screen.findByTestId('operator-detail-stop');
    rerender(<OperatorDetailPanel operatorId={1} lockedUntil="11:40" onAction={vi.fn()} onDeleted={vi.fn()} />);
    expect(screen.queryByTestId('operator-detail-lock')).toBeNull();
  });
});

describe('削除できない理由の一行', () => {
  it('もう停止している人に「停止してください」と言わない', async () => {
    detailApi.mockResolvedValue({ data: { ...BLOCKED_DETAIL, active: false } } as never);
    render(<OperatorDetailPanel operatorId={1} onAction={vi.fn()} onDeleted={vi.fn()} />);
    const note = await screen.findByTestId('operator-detail-delete-blocked');
    expect(note.textContent).toContain('削除できません');
    expect(note.textContent).not.toContain('停止してください');
  });

  it('有効な人には停止を勧める', async () => {
    detailApi.mockResolvedValue({ data: BLOCKED_DETAIL } as never);
    render(<OperatorDetailPanel operatorId={1} onAction={vi.fn()} onDeleted={vi.fn()} />);
    expect((await screen.findByTestId('operator-detail-delete-blocked')).textContent).toContain('停止してください');
  });
});

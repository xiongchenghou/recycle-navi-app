// @vitest-environment jsdom
//
// ログイン記録・変更の記録の札（裁定 305〔仮番〕・D 稿 ④⑤）。
// 人を受け取ったらその人だけを取りに行く（変更の記録も ID で）／取れなかったら「0 件」と嘘を言わず失敗を言う。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChangeRecordsTab, LoginRecordsTab } from './OperatorRecordTabs';
import { operatorAdminApi } from '../../api/operators';
import { useLayoutStore } from '../../stores/useLayoutStore';

vi.mock('../../api/operators', () => ({
  operatorAdminApi: { loginEvents: vi.fn(), changeEvents: vi.fn() },
}));

const summary = { success: 1, failed: 0, newDevices: 0, newDevicesNotified: 0 };

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.mocked(operatorAdminApi.loginEvents).mockResolvedValue({ data: { events: [], summary, since: null } } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('ログイン記録', () => {
  it('人を受け取ったらその人だけを取り、札に名前と ✕ を出す', async () => {
    const onClear = vi.fn();
    render(<LoginRecordsTab lockedPeople={0} operator={{ id: 5, name: '試験 花子' }} onClearOperator={onClear} />);
    await waitFor(() => expect(operatorAdminApi.loginEvents).toHaveBeenCalledWith(expect.objectContaining({ operatorId: 5 })));
    expect(screen.getByTestId('operator-logins-person').textContent).toContain('試験 花子');
    fireEvent.click(screen.getByTestId('operator-logins-person-clear'));
    expect(onClear).toHaveBeenCalled();
  });

  it('人が無ければ全員（operatorId を送らない）・札も出さない', async () => {
    render(<LoginRecordsTab lockedPeople={0} />);
    await waitFor(() => expect(operatorAdminApi.loginEvents).toHaveBeenCalled());
    expect(vi.mocked(operatorAdminApi.loginEvents).mock.calls[0][0].operatorId).toBeUndefined();
    expect(screen.queryByTestId('operator-logins-person')).toBeNull();
  });

  it('「失敗だけ」で 0 件なら「失敗は無い」と言う（記録そのものが無いとは言わない）', async () => {
    render(<LoginRecordsTab lockedPeople={0} />);
    expect((await screen.findByTestId('operator-logins-empty')).textContent).toBe('この期間の記録はありません');
    fireEvent.click(screen.getByRole('radio', { name: '失敗だけ' }));
    await waitFor(() => expect(screen.getByTestId('operator-logins-empty').textContent).toBe('この期間に失敗したログインはありません'));
  });

  it('取れなかったら 0 件と言わず、失敗と再試行を出す', async () => {
    vi.mocked(operatorAdminApi.loginEvents).mockRejectedValue(new Error('down'));
    render(<LoginRecordsTab lockedPeople={0} />);
    expect(await screen.findByTestId('operator-logins-failed')).toBeTruthy();
    expect(screen.queryByTestId('operator-logins-empty')).toBeNull();
  });
});

describe('変更の記録', () => {
  const events = [
    { id: 1, occurredAt: '2026-11-21T10:00:00', actorName: '検証 一郎', actorLoginCode: 'zz-admin', targetName: '試験 花子', targetLoginCode: 'test-hanako', action: 'ROLE' },
    { id: 2, occurredAt: '2026-11-21T10:01:00', actorName: '検証 一郎', actorLoginCode: 'zz-admin', targetName: '試験 次郎', targetLoginCode: 'test-jiro', action: 'ROLE' },
  ];

  it('人を受け取ったら ID で取りに行き（ID を変えた前の記録も入る）、札に名前と ✕ を出す', async () => {
    vi.mocked(operatorAdminApi.changeEvents).mockResolvedValue({ data: { since: null, events: [events[0]] } } as never);
    const onClear = vi.fn();
    render(<ChangeRecordsTab operator={{ id: 5, name: '試験 花子' }} onClearOperator={onClear} />);
    await waitFor(() => expect(operatorAdminApi.changeEvents).toHaveBeenCalledWith(expect.objectContaining({ operatorId: 5 })));
    expect(screen.getByTestId('operator-changes-person').textContent).toContain('試験 花子');
    // 検索欄は空のまま（文字で絞ると、旧いログイン ID の記録が落ちる）
    expect((screen.getByTestId('operator-changes-search') as HTMLInputElement).value).toBe('');
    await waitFor(() => expect(screen.getAllByTestId('operator-change-row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('operator-changes-person-clear'));
    expect(onClear).toHaveBeenCalled();
  });

  it('人が無ければ全員（operatorId を送らない）・札も出さない', async () => {
    vi.mocked(operatorAdminApi.changeEvents).mockResolvedValue({ data: { since: null, events } } as never);
    render(<ChangeRecordsTab />);
    await waitFor(() => expect(screen.getAllByTestId('operator-change-row')).toHaveLength(2));
    expect(vi.mocked(operatorAdminApi.changeEvents).mock.calls[0][0]?.operatorId).toBeUndefined();
    expect(screen.queryByTestId('operator-changes-person')).toBeNull();
  });
});

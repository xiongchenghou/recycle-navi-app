// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LedgerRowActionBar } from './CashManagementPage';
import { cashApi } from '../api/cashManagement';
import { slipApi } from '../api/slips';
import { toast } from 'sonner';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { CashLedgerEntry } from '../types';

/**
 * 出納帳の行内操作バー（設計 §5-A・裁定4/9）の配線試験。
 *
 * <p>Task 4 の査読で「撤销条（sonner の action ボタン）の成功パスが {@code onDone()} を
 * 呼んでおらず、外す→元に戻す をしても表(/ledger)が更新されない」欠陥が見つかった
 * （このコミットで修正済み）。それ以外にもこの部品には描画テストが1本も無かった —
 * 権限ゲート（{@code canActOnLedgerRow}）・外す/伝票ごと作廃/撤销の3本の API 呼び出しは、
 * ここでしか壊れようがない。</p>
 *
 * <p>{@link LedgerRowActionBar} は {@code CashManagementPage.tsx} の非公開関数だったが、
 * 単体で描画するテスト対象を得るためだけに export した（他の構造は変えていない）。</p>
 */

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    cancelLedgerEntry: vi.fn(),
    confirmSlip: vi.fn(),
  },
}));
vi.mock('../api/slips', () => ({
  slipApi: { delete: vi.fn() },
}));
// sonner は React コンポーネントを引き込む実装を持つ。撤销条そのものの描画はサードパーティの
// 領分なので検証しない — toast.success に渡された action.onClick を直接呼び出すことで
// 「撤销条のボタンを押した」を模す。
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const cancelLedgerEntry = vi.mocked(cashApi.cancelLedgerEntry);
const confirmSlip = vi.mocked(cashApi.confirmSlip);
const slipDelete = vi.mocked(slipApi.delete);
const toastSuccess = vi.mocked(toast.success);

function makeEntry(overrides: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 501,
    entryDate: '2026-08-18',
    slipId: 4001,
    slipNo: 40010,
    customerName: '田中商店',
    plateNo: '1234',
    amount: 12000,
    operatorName: '田中',
    confirmedAt: '2026-08-18T09:15:00',
    ...overrides,
  } as CashLedgerEntry;
}

function renderBar(opts: { role?: string | null; entry?: CashLedgerEntry } = {}) {
  const entry = opts.entry ?? makeEntry();
  const onDone = vi.fn();
  render(
    <MemoryRouter>
      <LedgerRowActionBar entry={entry} role={opts.role === undefined ? 'ADMIN' : opts.role} onDone={onDone} />
    </MemoryRouter>
  );
  return { entry, onDone };
}

beforeEach(() => {
  // このテストが見ているのは配線（誰が押せて、何を呼ぶか）であって文言そのものではないが、
  // ボタンをテキストで探すので言語を固定する必要がある。既定は中文（大王の指示 2026-09-01）
  // なので、明示しないと以下の日本語断言が軒並み落ちる。
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '田中' });
  vi.clearAllMocks();
  cancelLedgerEntry.mockResolvedValue({ data: {} } as never);
  confirmSlip.mockResolvedValue({ data: {} } as never);
  slipDelete.mockResolvedValue({ data: {} } as never);
});

afterEach(() => cleanup());

describe('LedgerRowActionBar', () => {
  const removeWithReason = (reason: string) => {
    fireEvent.click(screen.getByRole('button', { name: '出納帳から外す' }));
    fireEvent.click(screen.getByRole('button', { name: /保留する/ })); // 外す前に「作廃／保留」を聞く → 保留は理由を入れて外す
    fireEvent.change(screen.getByTestId('ledger-cancel-reason'), { target: { value: reason } });
    fireEvent.click(screen.getByTestId('ledger-cancel-confirm'));
  };

  it('「外す」→ 理由を入れて確定すると cashApi.cancelLedgerEntry(id, 理由) を呼び、成功後に onDone を呼ぶ', async () => {
    const { entry, onDone } = renderBar();

    removeWithReason('金額の誤り');

    await waitFor(() => expect(cancelLedgerEntry).toHaveBeenCalledWith(entry.id, '金額の誤り'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it(
    '「外す」→ 撤销条の「元に戻す」で cashApi.confirmSlip(slipId, confirmedAt) を呼び、' +
      '成功後にもう一度 onDone を呼ぶ（Finding 1 の修正対象）',
    async () => {
      const { entry, onDone } = renderBar();

      removeWithReason('二重に記入した');
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));

      // 撤销条(toast.success の第2引数 action.onClick)を直接呼ぶ。
      const removeDoneCall = toastSuccess.mock.calls.find(([message]) => message === '出納帳から外しました');
      expect(removeDoneCall).toBeTruthy();
      const action = (removeDoneCall as unknown as [unknown, { action: { onClick: () => void } }])[1].action;
      expect(action).toBeTruthy();

      action.onClick();

      await waitFor(() => expect(confirmSlip).toHaveBeenCalledWith(entry.slipId, entry.confirmedAt));
      // ⚠️ ここが Finding 1: 修正前はここで toast.success しか呼ばれず、onDone() が
      // 呼ばれないまま — 表(/ledger)が更新されず、行が復活しても画面には出てこなかった。
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));
    }
  );

  it('🔴「伝票ごと作廃」は点一下では作廃しない。理由→確認を通って初めて slipApi.delete を呼び、成功後に onDone を呼ぶ', async () => {
    const { entry, onDone } = renderBar();

    fireEvent.click(screen.getByRole('button', { name: '伝票ごと作廃' }));
    expect(slipDelete).not.toHaveBeenCalled(); // 2026-10-09: 以前はここで固定理由のまま即作廃していた
    fireEvent.click(screen.getByRole('button', { name: '重複して入力した' }));
    fireEvent.click(screen.getByRole('button', { name: '作廃へ進む…' }));
    expect(slipDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '作廃する（1 枚）' }));

    await waitFor(() =>
      expect(slipDelete).toHaveBeenCalledWith(entry.slipId, '重複して入力した', '田中')
    );
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('理由が空の間は確定できず、API も呼ばれない。「戻る」で閉じても何も送らない', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: '出納帳から外す' }));
    fireEvent.click(screen.getByRole('button', { name: /保留する/ }));
    const confirm = screen.getByTestId('ledger-cancel-confirm');
    expect(confirm).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByTestId('ledger-cancel-reason'), { target: { value: '   ' } });
    expect(confirm).toHaveProperty('disabled', true);
    fireEvent.click(confirm);
    expect(cancelLedgerEntry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(screen.queryByTestId('ledger-cancel-confirm')).toBeNull();
    expect(cancelLedgerEntry).not.toHaveBeenCalled();
  });

  it('🔴「外す」は「作廃／保留」を聞く。作廃を選ぶと外さずに作廃ダイアログへ（やめるなら何も起きない）', async () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: '出納帳から外す' }));
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(cancelLedgerEntry).not.toHaveBeenCalled();
    expect(slipDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '出納帳から外す' }));
    fireEvent.click(screen.getByRole('button', { name: /作廃する/ }));
    expect(screen.getByTestId('void-slip-dialog')).toBeTruthy(); // 理由→確認の作廃ダイアログ
    expect(cancelLedgerEntry).not.toHaveBeenCalled(); // 作廃は伝票ごと（出納帳の行も一緒に取り消される）
    expect(slipDelete).not.toHaveBeenCalled();
  });

  it('OPERATOR は「外す」を押せる（作廃は ADMIN のまま disabled）。role 不明は両方 disabled', () => {
    renderBar({ role: 'OPERATOR' });
    expect(screen.getByRole('button', { name: '出納帳から外す' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: '伝票ごと作廃' })).toHaveProperty('disabled', true);
    // 外す前の「作廃／保留」でも、作廃は ADMIN だけ（保留は操作員も選べる）
    fireEvent.click(screen.getByRole('button', { name: '出納帳から外す' }));
    expect(screen.getByRole('button', { name: /作廃する/ })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: /保留する/ })).toHaveProperty('disabled', false);
    cleanup();
    renderBar({ role: null });
    expect(screen.getByRole('button', { name: '出納帳から外す' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '伝票ごと作廃' })).toHaveProperty('disabled', true);
  });
});

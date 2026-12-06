// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import PettyCashRefillForm from './PettyCashRefillForm';
import { expectUnloadBlocked, expectUnloadAllowed } from './unloadGuard.probe';

const addDeposit = vi.hoisted(() => vi.fn());
vi.mock('../../api/cashManagement', () => ({ cashApi: { addDeposit: (...args: unknown[]) => addDeposit(...args) } }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const refresh = vi.fn<(date: string) => Promise<boolean>>();
function show(operatorName: string | null = '現場担当') {
  return render(<PettyCashRefillForm available initialDate="2026-09-06" operatorName={operatorName} onRecorded={refresh} />);
}
function enterAmount(value = '1200') {
  fireEvent.change(screen.getByLabelText('補充金額（円）'), { target: { value } });
}
function submit() { fireEvent.click(screen.getByRole('button', { name: '補充を記録する' })); }

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  addDeposit.mockResolvedValue({ data: { id: 31 } });
  refresh.mockResolvedValue(true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('小口補充 — 既存二財布の入口と重複送信防止', () => {
  it('全角・桁区切りを円整数にして EXPENSE_FUND の既存端点だけへ送る', async () => {
    show();
    enterAmount('１２，３４５');
    fireEvent.change(screen.getByLabelText('補充日'), { target: { value: '2026-08-31' } });
    fireEvent.change(screen.getByLabelText('補充の備考（任意）'), { target: { value: ' 月末補充 ' } });
    submit();
    await waitFor(() => expect(refresh).toHaveBeenCalledWith('2026-08-31'));
    expect(addDeposit).toHaveBeenCalledExactlyOnceWith({ date: '2026-08-31', amount: 12345,
      depositType: 'EXPENSE_FUND', operatorName: '現場担当', notes: '月末補充' });
    expect(screen.getByRole('status').textContent).toContain('¥12,345');
    expect((screen.getByLabelText('補充金額（円）') as HTMLInputElement).disabled).toBe(true);
  });

  it.each(['', '0', '-1', '1.5', '1e3', '9007199254740992', '12,34'])('不正な金額 %s は送らず入力へ戻す', value => {
    show(); enterAmount(value); submit();
    expect(addDeposit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('1円以上');
    expect(document.activeElement).toBe(screen.getByLabelText('補充金額（円）'));
  });

  it('🔴 日付の字が読めないなら、Enter の送信でも古い日付で送らない', async () => {
    show(); enterAmount();
    const field = screen.getByLabelText('補充日');
    fireEvent.change(field, { target: { value: '2026/02/30' } });
    fireEvent.blur(field);
    await waitFor(() => expect((screen.getByRole('button', { name: '補充を記録する' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    await Promise.resolve();
    expect(addDeposit).not.toHaveBeenCalled();
  });

  it('日付が空なら送信しない', () => {
    show(); enterAmount();
    fireEvent.change(screen.getByLabelText('補充日'), { target: { value: '' } });
    submit();
    expect(addDeposit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('補充日').getAttribute('aria-invalid')).toBe('true');
  });

  it.each([null, '', '  '])('担当不明 %s なら送信不可', operator => {
    show(operator); enterAmount(); submit();
    expect(addDeposit).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: '補充を記録する' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('連打しても完了まで POST は一度', async () => {
    const pending = deferred<unknown>(); addDeposit.mockReturnValue(pending.promise);
    show(); enterAmount(); submit();
    fireEvent.click(screen.getByRole('button', { name: '記録中…' }));
    expect(addDeposit).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ data: { id: 31 } }); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('POST 成功後の帳簿読込失敗では成功を残し、再読込しても POST を繰り返さない', async () => {
    refresh.mockResolvedValueOnce(false).mockResolvedValue(true);
    show(); enterAmount(); submit();
    await screen.findByRole('status');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('帳簿を更新できません'));
    expect((screen.getByRole('button', { name: '次の補充を入力' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '補充日の帳簿を確認' }));
    await waitFor(() => expect((screen.getByRole('button', { name: '次の補充を入力' }) as HTMLButtonElement).disabled).toBe(false));
    expect(addDeposit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '次の補充を入力' }));
    expect((screen.getByLabelText('補充金額（円）') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('補充日') as HTMLInputElement).value).toBe('2026/09/06');
  });

  it('送信結果不明時は読込と明示的な帳簿確認を終えるまで新たな POST を許可しない', async () => {
    addDeposit.mockRejectedValue(new Error('network timeout'));
    show(); enterAmount(); submit();
    await screen.findByRole('checkbox');
    expect(screen.queryByRole('button', { name: '補充を記録する' })).toBeNull();
    await expectUnloadBlocked();
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '補充日の帳簿を確認' }));
    await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByRole('button', { name: '次の補充を入力' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '次の補充を入力' }));
    expect(addDeposit).toHaveBeenCalledTimes(1);
    await expectUnloadAllowed();
  });

  it('確定した 4xx 拒否ならサーバーの理由を出して金額の訂正を許す', async () => {
    addDeposit.mockRejectedValue({ isAxiosError: true, response: { status: 400, data: { message: '補充日を確認してください' } } });
    show(); enterAmount(); submit();
    await screen.findByText('補充日を確認してください');
    expect((screen.getByLabelText('補充金額（円）') as HTMLInputElement).disabled).toBe(false);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('遅れて取得した業務日は初期値へ反映し、手入力の日付は上書きしない', () => {
    const view = show();
    view.rerender(<PettyCashRefillForm available initialDate="2026-09-07" operatorName="現場担当" onRecorded={refresh} />);
    expect((screen.getByLabelText('補充日') as HTMLInputElement).value).toBe('2026/09/07');
    fireEvent.change(screen.getByLabelText('補充日'), { target: { value: '2026-08-31' } });
    view.rerender(<PettyCashRefillForm available initialDate="2026-09-08" operatorName="現場担当" onRecorded={refresh} />);
    expect((screen.getByLabelText('補充日') as HTMLInputElement).value).toBe('2026/08/31');
  });

  it.each([['zh-CN', '记录补款', '补款金额（日元）'], ['en-US', 'Record refill', 'Refill amount (JPY)']] as const)
  ('%s 表示でも保存内容と担当名は変えない', async (locale, button, label) => {
    useLayoutStore.setState({ locale }); show();
    fireEvent.change(screen.getByLabelText(label), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(addDeposit).toHaveBeenCalledTimes(1));
    expect(addDeposit.mock.calls[0][0]).toMatchObject({ depositType: 'EXPENSE_FUND', operatorName: '現場担当', amount: 1200 });
  });
});

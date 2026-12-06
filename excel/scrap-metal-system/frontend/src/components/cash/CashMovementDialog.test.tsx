// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashAccountTask, CashAllowedAction } from '../../types/cashControl';

const transfer = vi.fn();
const externalCash = vi.fn();

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    transfer: (...args: unknown[]) => transfer(...args),
    externalCash: (...args: unknown[]) => externalCash(...args),
  },
}));

import CashMovementDialog from './CashMovementDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { expectUnloadBlocked } from './unloadGuard.probe';
import { menuOptionLabels } from '../ui/selectFieldTesting';
import { selectMenuValues } from '../ui/selectMenuTesting';

const drawerAccount: CashAccountTask = {
  accountCode: 'PURCHASE_DRAWER',
  readiness: 'READY',
  nextTask: 'READY',
  allowedActions: ['TRANSFER_FROM_SAFE'],
  restrictedBalance: 0,
};

const pettyAccount: CashAccountTask = {
  accountCode: 'PETTY_CASH',
  readiness: 'READY',
  nextTask: 'READY',
  allowedActions: ['TRANSFER_FROM_SAFE'],
  restrictedBalance: 0,
};

const safeAccount: CashAccountTask = {
  accountCode: 'SAFE_RESERVE',
  readiness: 'READY',
  nextTask: 'READY',
  allowedActions: ['RECORD_EXTERNAL_CASH_IN', 'RECORD_EXTERNAL_CASH_OUT'],
  restrictedBalance: 0,
};

const quantityLabels = [
  '1万円札の枚数',
  '5千円札の枚数',
  '千円札の枚数',
  '500円玉の枚数',
  '100円玉の枚数',
  '50円玉の枚数',
  '10円玉の枚数',
  '5円玉の枚数',
  '1円玉の枚数',
] as const;

const quantities = ['2', '1', '3', '1', '2', '1', '4', '1', '5'] as const;

function fillQuantities(values: readonly string[] = quantities) {
  quantityLabels.forEach((label, index) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value: values[index] } });
  });
}

function axiosErrorWithStatus(status: number): AxiosError {
  const error = new AxiosError('boom');
  error.response = {
    data: { message: status === 400 ? '入力を確認してください' : 'server error' },
    status,
    statusText: 'error',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  };
  return error;
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  transfer.mockReset();
  externalCash.mockReset();
  useAuthStore.setState({ operatorId: 7, operatorName: '田中 一郎' });
});

afterEach(cleanup);

describe('CashMovementDialog', () => {
  it('shows the logged-in audit identity and fails closed when it is unknown', () => {
    const { unmount } = render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );
    expect(screen.getByText('ログイン中：田中 一郎')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
    unmount();

    useAuthStore.setState({ operatorId: null, operatorName: null });
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );
    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '補充' } });
    expect(screen.getByText('ログイン中：確認できません')).toBeTruthy();
    expect((screen.getByRole('button', { name: '内容を確認' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ['transfer targets SAFE', 'TRANSFER_FROM_SAFE', safeAccount],
    ['transfer permission is absent', 'TRANSFER_FROM_SAFE', { ...drawerAccount, allowedActions: [] }],
    ['external cash targets a drawer', 'RECORD_EXTERNAL_CASH_IN', drawerAccount],
    [
      'external permission is absent',
      'RECORD_EXTERNAL_CASH_OUT',
      { ...safeAccount, allowedActions: ['RECORD_EXTERNAL_CASH_IN'] },
    ],
    ['action is unsupported at runtime', 'START_COUNT', safeAccount],
  ])('fails closed when %s', (_case, action, account) => {
    render(
      <CashMovementDialog
        action={action as CashAllowedAction}
        account={account as CashAccountTask}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    expect(screen.getByRole('alert').textContent).toContain('現金移動の対象を確認できません');
    expect(screen.queryByLabelText('1万円札の枚数')).toBeNull();
    expect(screen.queryByLabelText('現在の操作者PIN')).toBeNull();
    expect(transfer).not.toHaveBeenCalled();
    expect(externalCash).not.toHaveBeenCalled();
  });

  it('requires an explicit nine-denomination vector and a positive total before confirmation', () => {
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    const confirm = screen.getByRole('button', { name: '内容を確認' }) as HTMLButtonElement;
    const eightZeros = ['0', '0', '0', '0', '0', '0', '0', '0', ''];
    fillQuantities(eightZeros);
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '営業開始前の補充' } });

    expect(confirm.disabled).toBe(true);
    expect(screen.getByText(/9金種をすべて明示/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('1円玉の枚数'), { target: { value: '0' } });
    expect(confirm.disabled).toBe(true);
    expect(screen.getByText(/合計が1円以上/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('1円玉の枚数'), { target: { value: '1' } });
    expect(confirm.disabled).toBe(false);
  });

  it('confirms the full SAFE-to-drawer vector and records exactly the displayed total', async () => {
    transfer.mockResolvedValue({ data: { transferId: 'tr-1', amount: 28_800 } });
    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={onClose}
        onCompleted={onCompleted}
      />
    );

    expect(screen.getByText('金庫・予備現金')).toBeTruthy();
    expect(screen.getByText(/買取現金箱/)).toBeTruthy();
    expect(screen.queryByLabelText('参照番号（必須）')).toBeNull();
    expect(screen.queryByText(/2000/)).toBeNull();

    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '  営業開始前の補充  ' } });
    fireEvent.click(screen.getByRole('button', { name: '内容を確認' }));

    const summary = screen.getByRole('region', { name: '送信内容の確認' });
    expect(within(summary).getByText('出金元')).toBeTruthy();
    expect(within(summary).getByText('金庫・予備現金')).toBeTruthy();
    expect(within(summary).getByText('入金先')).toBeTruthy();
    expect(within(summary).getByText('買取現金箱（現物箱A）')).toBeTruthy();
    expect(within(summary).getByText('¥28,800')).toBeTruthy();
    quantityLabels.forEach((label) => {
      expect(within(summary).getByText(label.replace('の枚数', ''))).toBeTruthy();
    });
    quantities.forEach((quantity) => {
      expect(within(summary).getAllByText(`${quantity}枚`).length).toBeGreaterThan(0);
    });

    const submit = screen.getByRole('button', { name: 'この内容で記録' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '１２34' } });
    fireEvent.click(submit);

    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(1));
    expect(transfer.mock.calls[0][0]).toEqual({
      toAccount: 'PURCHASE_DRAWER',
      denominations: {
        yen10000: 2,
        yen5000: 1,
        yen1000: 3,
        yen500: 1,
        yen100: 2,
        yen50: 1,
        yen10: 4,
        yen5: 1,
        yen1: 5,
      },
      pin: '1234',
      reason: '営業開始前の補充',
    });
    expect(transfer.mock.calls[0][0]).not.toHaveProperty('externalReference');
    expect(typeof transfer.mock.calls[0][1]).toBe('string');
    expect(transfer.mock.calls[0][1]).not.toBe('');
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['RECORD_EXTERNAL_CASH_IN', 'BANK', 'IN', '銀行', '入金元', '入金先'],
    ['RECORD_EXTERNAL_CASH_OUT', 'OTHER_WALLET', 'OUT', '別財布', '出金元', '出金先'],
  ] as const)(
    'records %s only with a selected supported external location',
    async (action, externalLocation, direction, locationLabel, fromLabel, toLabel) => {
      externalCash.mockResolvedValue({ data: { eventId: 11, amount: 5_000 } });
      render(
        <CashMovementDialog action={action} account={safeAccount} onClose={vi.fn()} onCompleted={vi.fn()} />
      );

      expect(menuOptionLabels()).toEqual([
        '選択してください',
        '銀行',
        '別財布',
      ]);
      expect(screen.getByLabelText('参照番号（必須）')).toBeTruthy();

      fillQuantities(['0', '1', '0', '0', '0', '0', '0', '0', '0']);
      fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '金庫残高の調整' } });
      fireEvent.change(screen.getByLabelText('参照番号（必須）'), { target: { value: 'ATM-20260830' } });
      const confirm = screen.getByRole('button', { name: '内容を確認' }) as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('外部の保管先'), {
        target: { value: externalLocation },
      });
      fireEvent.click(confirm);

      const summary = screen.getByRole('region', { name: '送信内容の確認' });
      expect(within(summary).getByText(fromLabel)).toBeTruthy();
      expect(within(summary).getByText(toLabel)).toBeTruthy();
      expect(within(summary).getByText(locationLabel)).toBeTruthy();
      expect(within(summary).getByText('金庫・予備現金')).toBeTruthy();
      expect(within(summary).getByText('ATM-20260830')).toBeTruthy();

      fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '9876' } });
      fireEvent.click(screen.getByRole('button', { name: 'この内容で記録' }));

      await waitFor(() => expect(externalCash).toHaveBeenCalledTimes(1));
      expect(externalCash.mock.calls[0][0]).toEqual({
        direction,
        source: externalLocation,
        externalReference: 'ATM-20260830',
        denominations: {
          yen10000: 0,
          yen5000: 1,
          yen1000: 0,
          yen500: 0,
          yen100: 0,
          yen50: 0,
          yen10: 0,
          yen5: 0,
          yen1: 0,
        },
        pin: '9876',
        reason: '金庫残高の調整',
      });
      expect(typeof externalCash.mock.calls[0][1]).toBe('string');
    }
  );

  it('rejects an external location outside BANK and OTHER_WALLET even if the DOM is tampered with', () => {
    render(
      <CashMovementDialog
        action="RECORD_EXTERNAL_CASH_IN"
        account={safeAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities(['0', '1', '0', '0', '0', '0', '0', '0', '0']);
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '外部入金' } });
    // 下拉が原生でなくなり、DOM に選択肢を足して選ぶ経路そのものが無くなった（一覧は props からしか作らない）
    const select = screen.getByLabelText('外部の保管先');
    expect(selectMenuValues(select)).toEqual(['', 'BANK', 'OTHER_WALLET']);

    expect((screen.getByRole('button', { name: '内容を確認' }) as HTMLButtonElement).disabled).toBe(true);
    expect(externalCash).not.toHaveBeenCalled();
  });

  it('requires an external reference and accepts the backend maximum of 160 characters', async () => {
    externalCash.mockResolvedValue({ data: { eventId: 12, amount: 5_000 } });
    render(
      <CashMovementDialog
        action="RECORD_EXTERNAL_CASH_IN"
        account={safeAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities(['0', '1', '0', '0', '0', '0', '0', '0', '0']);
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '銀行から補充' } });
    fireEvent.change(screen.getByLabelText('外部の保管先'), { target: { value: 'BANK' } });
    const reference = screen.getByLabelText('参照番号（必須）') as HTMLInputElement;
    const confirm = screen.getByRole('button', { name: '内容を確認' }) as HTMLButtonElement;
    expect(reference.value).toBe('');
    expect(reference.maxLength).toBe(160);
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(externalCash).not.toHaveBeenCalled();

    const maximumReference = 'R'.repeat(160);
    fireEvent.change(reference, { target: { value: maximumReference } });
    expect(reference.value).toBe(maximumReference);
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'この内容で記録' }));

    await waitFor(() => expect(externalCash).toHaveBeenCalledTimes(1));
    expect(externalCash.mock.calls[0][0]).toMatchObject({ externalReference: maximumReference });
  });

  it('allows submission only with an exact four-digit normalized PIN', () => {
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '補充' } });
    fireEvent.click(screen.getByRole('button', { name: '内容を確認' }));

    const pin = screen.getByLabelText('現在の操作者PIN') as HTMLInputElement;
    const submit = screen.getByRole('button', { name: 'この内容で記録' }) as HTMLButtonElement;
    expect(pin.maxLength).toBe(4);

    fireEvent.change(pin, { target: { value: '12a' } });
    expect(pin.value).toBe('12');
    expect(submit.disabled).toBe(true);

    fireEvent.change(pin, { target: { value: '１２３' } });
    expect(pin.value).toBe('123');
    expect(submit.disabled).toBe(true);

    fireEvent.change(pin, { target: { value: '１２３４５' } });
    expect(pin.value).toBe('1234');
    expect(submit.disabled).toBe(false);
  });

  it('keeps the movement reason within the backend maximum of 2000 characters', () => {
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    const reason = screen.getByLabelText('用途・理由') as HTMLTextAreaElement;
    expect(reason.maxLength).toBe(2_000);
    fireEvent.change(reason, { target: { value: '理'.repeat(2_001) } });
    expect(reason.value).toHaveLength(2_000);
  });

  it('keeps business input and the same command key while clearing PIN after failure', async () => {
    transfer
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { transferId: 'tr-1', amount: 28_800 } });
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={pettyAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '小口補充' } });
    fireEvent.click(screen.getByRole('button', { name: '内容を確認' }));
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'この内容で記録' }));

    await screen.findByRole('alert');
    expect(screen.getByText('小口補充')).toBeTruthy();
    expect(screen.getByText('¥28,800')).toBeTruthy();
    expect(screen.getByLabelText('現在の操作者PIN')).toHaveProperty('value', '');

    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: '同じ内容でもう一度実行' }));

    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(2));
    expect(transfer.mock.calls[0][1]).toBe(transfer.mock.calls[1][1]);
    expect(transfer.mock.calls[1][0]).toMatchObject({ reason: '小口補充', pin: '5678' });
  });

  it('allows correction and closing after an explicit 4xx rejection', async () => {
    transfer.mockRejectedValue(axiosErrorWithStatus(400));
    const onClose = vi.fn();
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={onClose}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '補充' } });
    fireEvent.click(screen.getByRole('button', { name: '内容を確認' }));
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'この内容で記録' }));

    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: '修正する' }).className).toContain('min-h-12');
    fireEvent.click(screen.getByRole('button', { name: '修正する' }));
    expect(screen.getByLabelText('用途・理由')).toHaveProperty('value', '補充');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('locks an uncertain movement draft, cannot close, and retries the same content with the same key', async () => {
    transfer
      .mockRejectedValueOnce(new AxiosError('Network Error'))
      .mockResolvedValueOnce({ data: { transferId: 'tr-1', amount: 28_800 } });
    const onClose = vi.fn();
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={onClose}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '補充' } });
    fireEvent.click(screen.getByRole('button', { name: '内容を確認' }));
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'この内容で記録' }));

    expect(await screen.findByText(/結果未確認です/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '修正する' })).toBeNull();
    const close = screen.getByRole('button', { name: '閉じる' }) as HTMLButtonElement;
    expect(close.disabled).toBe(true);
    fireEvent.click(close);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
    await expectUnloadBlocked();

    const pin = screen.getByLabelText('現在の操作者PIN') as HTMLInputElement;
    expect(pin.value).toBe('');
    expect(pin.disabled).toBe(false);
    fireEvent.change(pin, { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: '同じ内容でもう一度実行' }));

    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(2));
    expect(transfer.mock.calls[1][0]).toEqual({ ...transfer.mock.calls[0][0], pin: '5678' });
    expect(transfer.mock.calls[1][1]).toBe(transfer.mock.calls[0][1]);
  });

  it('does not allow the dialog to close while a money command is in flight', async () => {
    transfer.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    render(
      <CashMovementDialog
        action="TRANSFER_FROM_SAFE"
        account={drawerAccount}
        onClose={onClose}
        onCompleted={vi.fn()}
      />
    );

    fillQuantities();
    fireEvent.change(screen.getByLabelText('用途・理由'), { target: { value: '補充' } });
    fireEvent.click(screen.getByRole('button', { name: '内容を確認' }));
    fireEvent.change(screen.getByLabelText('現在の操作者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'この内容で記録' }));
    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses a mobile-full dialog and at least 48px form targets without ever exposing 2000 yen', () => {
    render(
      <CashMovementDialog
        action="RECORD_EXTERNAL_CASH_IN"
        account={safeAccount}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    expect(screen.getByRole('dialog').className).toContain('h-full');
    for (const label of quantityLabels) {
      expect(screen.getByLabelText(label).className).toContain('min-h-12');
    }
    expect(screen.getByLabelText('外部の保管先').className).toContain('min-h-12');
    expect(screen.getByLabelText('参照番号（必須）').className).toContain('min-h-12');
    expect(screen.getByLabelText('用途・理由').className).toContain('min-h-20');
    expect(screen.getByRole('button', { name: '内容を確認' }).className).toContain('min-h-12');
    expect(screen.queryByText(/2000/)).toBeNull();
    expect(screen.queryByLabelText(/2000/)).toBeNull();
  });
});

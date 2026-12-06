// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CashPrimaryTask, VarianceSettlementContext } from '../../types/cashControl';

const getContext = vi.hoisted(() => vi.fn());
const settleVariance = vi.hoisted(() => vi.fn());
const getOperators = vi.hoisted(() => vi.fn());
const getKey = vi.hoisted(() => vi.fn());
const markSucceeded = vi.hoisted(() => vi.fn());
const discardDraft = vi.hoisted(() => vi.fn());

vi.mock('../../api/cashControl', () => ({
  cashControlApi: {
    getVarianceSettlementContext: (...args: unknown[]) => getContext(...args),
    settleVariance: (...args: unknown[]) => settleVariance(...args),
  },
}));

vi.mock('../../api/statistics', () => ({
  operatorApi: {
    getAll: (...args: unknown[]) => getOperators(...args),
  },
}));

vi.mock('../../hooks/useCashCommandKey', () => ({
  useCashCommandKey: () => ({ getKey, markSucceeded, discardDraft }),
}));

import CashVarianceSettlementDialog from './CashVarianceSettlementDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { menuOptionLabels } from '../ui/selectFieldTesting';

const zeroVector = {
  yen10000: 0,
  yen5000: 0,
  yen1000: 0,
  yen500: 0,
  yen100: 0,
  yen50: 0,
  yen10: 0,
  yen5: 0,
  yen1: 0,
};

const task: CashPrimaryTask = {
  type: 'VARIANCE_SETTLEMENT_REQUIRED',
  label: '買取現金箱の差額を精算してください',
  explanation: '管理者が現物を精算します。',
  target: {
    kind: 'COUNT_SESSION',
    accountCode: 'PURCHASE_DRAWER',
    countSessionId: 'variance-session-1',
  },
  urgency: 'BLOCKING',
  primaryAction: 'SETTLE_VARIANCE',
};

const shortageContext: VarianceSettlementContext = {
  sessionId: 'variance-session-1',
  accountCode: 'PURCHASE_DRAWER',
  varianceKind: 'SHORTAGE',
  expectedTotal: 120_000,
  actualTotal: 119_000,
  absoluteVariance: 1_000,
  acceptedDenominations: { ...zeroVector, yen1000: 119 },
  currentCustodian: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
  allowedActions: ['SETTLE_VARIANCE'],
};

const overageContext: VarianceSettlementContext = {
  ...shortageContext,
  varianceKind: 'OVERAGE',
  expectedTotal: 119_000,
  actualTotal: 120_000,
  acceptedDenominations: { ...zeroVector, yen1000: 120 },
};

const activeOperators = [
  { id: 7, name: '田中 一郎' },
  { id: 8, name: '佐藤 花子' },
  { id: 9, name: '管理者 青木' },
];

const onClose = vi.fn();
const onCompleted = vi.fn<() => Promise<void>>();

function renderDialog(nextTask: CashPrimaryTask = task) {
  return render(
    <CashVarianceSettlementDialog
      task={nextTask}
      onClose={onClose}
      onCompleted={onCompleted}
    />,
  );
}

function fillNineInputs(dialog: HTMLElement, groupLabel: string, value = '0') {
  const group = within(dialog).getByRole('group', { name: groupLabel });
  within(group).getAllByRole('textbox').forEach((input) => {
    fireEvent.change(input, { target: { value } });
  });
}

function fillShortageVectors(dialog: HTMLElement) {
  fillNineInputs(dialog, '不足分として入れる9金種');
  fillNineInputs(dialog, '精算後に数え直す9金種');
  fireEvent.change(within(dialog).getByLabelText('不足分の千円札の枚数'), {
    target: { value: '1' },
  });
  fireEvent.change(within(dialog).getByLabelText('精算後の千円札の枚数'), {
    target: { value: '120' },
  });
}

function fillOverageVectors(dialog: HTMLElement) {
  fillNineInputs(dialog, '封印袋へ移す9金種');
  fillNineInputs(dialog, '精算後に数え直す9金種');
  fireEvent.change(within(dialog).getByLabelText('封印分の千円札の枚数'), {
    target: { value: '1' },
  });
  fireEvent.change(within(dialog).getByLabelText('精算後の千円札の枚数'), {
    target: { value: '119' },
  });
}

async function chooseActiveOperator(dialog: HTMLElement, operatorId: number) {
  fireEvent.click(await within(dialog).findByRole('radio', { name: '現役操作員から選ぶ' }));
  fireEvent.change(within(dialog).getByLabelText('現役操作員'), {
    target: { value: String(operatorId) },
  });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ operatorId: 99, operatorName: '管理者 青木' });
  getContext.mockResolvedValue({ data: shortageContext });
  getOperators.mockResolvedValue({ data: activeOperators });
  settleVariance.mockResolvedValue({ data: { sessionId: 'variance-session-1', closeVersionId: 91 } });
  getKey.mockReturnValue('variance-key-1');
  onCompleted.mockResolvedValue();
});

afterEach(cleanup);

describe('現金差額の精算', () => {
  it('shows the logged-in operator who will remain in the audit trail', async () => {
    renderDialog();

    expect(await screen.findByText('ログイン中：管理者 青木')).toBeTruthy();
    expect(screen.getByText(/この人が監査記録に残ります/)).toBeTruthy();
  });
  it('対象セッションのサーバー事実だけを表示し、2組の9金種を空欄から求める', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });

    await waitFor(() => expect(getContext).toHaveBeenCalledWith('variance-session-1'));
    expect(await within(dialog).findByText('不足')).toBeTruthy();
    expect(dialog.textContent).toContain('帳簿上 ¥120,000');
    expect(dialog.textContent).toContain('点検結果 ¥119,000');
    expect(dialog.textContent).toContain('不足額 ¥1,000');
    expect(within(dialog).getByRole('group', { name: '不足分として入れる9金種' })).toBeTruthy();
    expect(within(dialog).getByRole('group', { name: '精算後に数え直す9金種' })).toBeTruthy();
    expect(within(dialog).getAllByRole('textbox').filter((input) => input.getAttribute('aria-label')?.includes('枚数'))).toHaveLength(18);
    expect(dialog.textContent).not.toMatch(/2千円|2,000円/);
    expect((within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('不足は現役一覧にいる現在担当者を選び、2組の入力をそのまま送る', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');

    fillShortageVectors(dialog);
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '不足分を担当者が補填' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '１２３４' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));

    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(1));
    expect(settleVariance).toHaveBeenCalledWith('variance-session-1', {
      settlementDenominations: { ...zeroVector, yen1000: 1 },
      finalDenominations: { ...zeroVector, yen1000: 120 },
      fundsProviderOperatorId: 7,
      reason: '不足分を担当者が補填',
      pin: '1234',
    }, 'variance-key-1');
    expect(markSucceeded).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('不足は現在担当者以外の現役操作員も一覧から選べる', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    await chooseActiveOperator(dialog, 8);

    expect(menuOptionLabels()).toContain('田中 一郎（現在担当者）');
    expect(menuOptionLabels()).toContain('佐藤 花子');
    expect(menuOptionLabels()).toContain('管理者 青木');
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '別の現役操作員が補填' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));

    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(1));
    expect(settleVariance.mock.calls[0][1]).toMatchObject({ fundsProviderOperatorId: 8 });
    expect(settleVariance.mock.calls[0][1]).not.toHaveProperty('fundsProviderName');
  });

  it('現在担当者が現役一覧にいない場合はoperatorIdとして選択も送信もできない', async () => {
    getOperators.mockResolvedValue({ data: activeOperators.filter((operator) => operator.id !== 7) });
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    fireEvent.click(await within(dialog).findByRole('radio', { name: '現役操作員から選ぶ' }));

    expect(within(dialog).queryByRole('option', { name: /田中 一郎/ })).toBeNull();
    expect(within(dialog).getByText(/現在担当者 田中 一郎 は現役操作員一覧にいない/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '現役確認' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });
    const submit = within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('不足を別の人が補填するときは氏名だけを送り、担当者IDと混ぜない', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    fireEvent.click(within(dialog).getByRole('radio', { name: '外部資金源を入力' }));
    fireEvent.change(within(dialog).getByLabelText('外部資金提供者名'), { target: { value: '山田商店' } });
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '外部財布から補填' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));

    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(1));
    const request = settleVariance.mock.calls[0][1];
    expect(request.fundsProviderName).toBe('山田商店');
    expect(request).not.toHaveProperty('fundsProviderOperatorId');
  });

  it.each(['1', '123', '12345'])('管理者PINが4桁でない「%s」なら送信しない', async (invalidPin) => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: 'PIN形式確認' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: invalidPin } });

    const submit = within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('超過は封印番号を要求し、資金提供者を送らない', async () => {
    getContext.mockResolvedValue({ data: overageContext });
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    expect(await within(dialog).findByText('超過')).toBeTruthy();
    fillOverageVectors(dialog);
    fireEvent.change(within(dialog).getByLabelText('封印番号'), { target: { value: 'seal-009' } });
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '超過分を封印' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));

    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(1));
    const request = settleVariance.mock.calls[0][1];
    expect(request.sealNo).toBe('seal-009');
    expect(request.settlementDenominations).toEqual({ ...zeroVector, yen1000: 1 });
    expect(request.finalDenominations).toEqual({ ...zeroVector, yen1000: 119 });
    expect(request).not.toHaveProperty('fundsProviderOperatorId');
    expect(request).not.toHaveProperty('fundsProviderName');
  });

  it('移動合計がサーバー差額と違えば入力確認を表示して送信しない', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillNineInputs(dialog, '不足分として入れる9金種');
    fillNineInputs(dialog, '精算後に数え直す9金種');
    fireEvent.change(within(dialog).getByLabelText('精算後の千円札の枚数'), {
      target: { value: '120' },
    });
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '入力確認' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });

    expect(within(dialog).getByText('移動合計が差額 ¥1,000 と一致していません。')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement).disabled).toBe(true);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('精算後合計が帳簿上金額と違えば入力確認を表示して送信しない', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    fireEvent.change(within(dialog).getByLabelText('精算後の千円札の枚数'), {
      target: { value: '119' },
    });
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '入力確認' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });

    expect(within(dialog).getByText('精算後合計が帳簿上 ¥120,000 と一致していません。')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement).disabled).toBe(true);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('合計が同額でも不足の金種別増分が違えば送信しない', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillNineInputs(dialog, '不足分として入れる9金種');
    fillNineInputs(dialog, '精算後に数え直す9金種');
    fireEvent.change(within(dialog).getByLabelText('不足分の500円玉の枚数'), {
      target: { value: '2' },
    });
    fireEvent.change(within(dialog).getByLabelText('精算後の千円札の枚数'), {
      target: { value: '120' },
    });
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '金種確認' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });

    expect(dialog.textContent).toContain('今回入力した移動合計 ¥1,000');
    expect(dialog.textContent).toContain('数え直した入力合計 ¥120,000');
    expect(within(dialog).getByText('金種ごとの増減が点検内訳と一致していません。')).toBeTruthy();
    expect(dialog.textContent).toContain('これは送信前の入力確認であり、最終判定はサーバーが行います。');
    expect((within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement).disabled).toBe(true);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('合計が同額でも超過の金種別減分が違えば送信しない', async () => {
    getContext.mockResolvedValue({ data: overageContext });
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('超過');
    fillNineInputs(dialog, '封印袋へ移す9金種');
    fillNineInputs(dialog, '精算後に数え直す9金種');
    fireEvent.change(within(dialog).getByLabelText('封印分の500円玉の枚数'), {
      target: { value: '2' },
    });
    fireEvent.change(within(dialog).getByLabelText('精算後の千円札の枚数'), {
      target: { value: '119' },
    });
    fireEvent.change(within(dialog).getByLabelText('封印番号'), { target: { value: 'SEAL-WRONG' } });
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '金種確認' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });

    expect(dialog.textContent).toContain('今回入力した移動合計 ¥1,000');
    expect(dialog.textContent).toContain('数え直した入力合計 ¥119,000');
    expect(within(dialog).getByText('金種ごとの増減が点検内訳と一致していません。')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement).disabled).toBe(true);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('Java int範囲外の金種数量でも描画を壊さず送信しない', async () => {
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);

    expect(() => fireEvent.change(within(dialog).getByLabelText('不足分の1万円札の枚数'), {
      target: { value: '2147483648' },
    })).not.toThrow();
    expect(dialog.textContent).toContain('今回入力した移動合計 未完成');
    expect((within(dialog).getByRole('button', { name: '差額精算を確定' }) as HTMLButtonElement).disabled).toBe(true);
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('封印番号を80文字、理由を2000文字に収めて境界内だけを送る', async () => {
    getContext.mockResolvedValue({ data: overageContext });
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('超過');
    fillOverageVectors(dialog);
    fireEvent.change(within(dialog).getByLabelText('封印番号'), {
      target: { value: 'S'.repeat(81) },
    });
    fireEvent.change(within(dialog).getByLabelText('精算理由'), {
      target: { value: '理'.repeat(2001) },
    });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });

    expect((within(dialog).getByLabelText('封印番号') as HTMLInputElement).value).toHaveLength(80);
    expect((within(dialog).getByLabelText('精算理由') as HTMLTextAreaElement).value).toHaveLength(2000);
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));
    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(1));
    expect(settleVariance.mock.calls[0][1].sealNo).toHaveLength(80);
    expect(settleVariance.mock.calls[0][1].reason).toHaveLength(2000);
  });

  it('サーバーが操作を許可しないときは理由を表示して入力を出さない', async () => {
    getContext.mockResolvedValue({
      data: { ...shortageContext, allowedActions: [], blockingReason: '引継ぎ完了後に精算してください。' },
    });
    renderDialog();

    expect(await screen.findByText('現在、この差額は精算できません')).toBeTruthy();
    expect(screen.getByText('引継ぎ完了後に精算してください。')).toBeTruthy();
    expect(screen.queryByLabelText('管理者PIN')).toBeNull();
  });

  it('セッションまたは口座が違う応答では精算を止める', async () => {
    getContext.mockResolvedValue({ data: { ...shortageContext, sessionId: 'other-session' } });
    renderDialog();

    expect(await screen.findByText('差額精算の対象を確認できません')).toBeTruthy();
    expect(settleVariance).not.toHaveBeenCalled();
  });

  it('失敗時はPINだけ消し、同じ入力と同じ幂等キーで再試行する', async () => {
    settleVariance.mockRejectedValue(new Error('network'));
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '不足分を補填' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));
    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(1));

    expect((within(dialog).getByLabelText('管理者PIN') as HTMLInputElement).value).toBe('');
    expect((within(dialog).getByLabelText('精算理由') as HTMLTextAreaElement).value).toBe('不足分を補填');
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '5678' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'もう一度試す' }));
    await waitFor(() => expect(settleVariance).toHaveBeenCalledTimes(2));
    expect(settleVariance.mock.calls[1][2]).toBe(settleVariance.mock.calls[0][2]);
  });

  it('命令成功後に画面更新だけ失敗したら記録済みとして再送を止める', async () => {
    onCompleted.mockRejectedValue(new Error('refresh'));
    renderDialog();
    const dialog = screen.getByRole('dialog', { name: '現金差額の精算' });
    await within(dialog).findByText('不足');
    fillShortageVectors(dialog);
    await chooseActiveOperator(dialog, 7);
    fireEvent.change(within(dialog).getByLabelText('精算理由'), { target: { value: '不足分を補填' } });
    fireEvent.change(within(dialog).getByLabelText('管理者PIN'), { target: { value: '1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '差額精算を確定' }));

    expect(await within(dialog).findByText(/差額精算は記録済み/)).toBeTruthy();
    const recorded = within(dialog).getByRole('button', { name: '記録済み' }) as HTMLButtonElement;
    expect(recorded.disabled).toBe(true);
    fireEvent.click(recorded);
    expect(settleVariance).toHaveBeenCalledTimes(1);
  });
});

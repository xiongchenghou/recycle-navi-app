// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, transcribe: vi.fn() }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(),
  transcribeCounterOperatorDeclaration: (...a: unknown[]) => state.transcribe(...a),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';
import { toast } from 'sonner';

const operatorRoute = '{"idExitRoute":"OPERATOR_INPUT","mode":"PURCHASE"}';
const base = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, intakeId: null, submittedJson: '{}', displayJson: operatorRoute };

function mount(session: Record<string, unknown>, extra: { managementOnly?: boolean; onPickIdExit?: (r: string) => Promise<void> } = {}) {
  state.session = { ...base, ...session };
  render(<CounterSessionStrip sessionId="s1" who="架空" managementOnly={extra.managementOnly}
    onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} slipFinished={false} onPickIdExit={extra.onPickIdExit as never} />);
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.clearAllMocks(); state.transcribe = vi.fn(async () => undefined); });
afterEach(cleanup);

const fill = () => {
  for (const [id, value] of [['name', '合成 次郎'], ['address', '合成県合成市1-2-3'], ['phone', '09000000001'], ['age', '41']] as const)
    fireEvent.change(screen.getByTestId(`counter-operator-input-${id}`), { target: { value } });
};

describe('受付条: 「代理入力」', () => {
  it('操作員が代理入力の道を選んだ受付にだけ出る（陽性対照＝出る／陰性＝道なし・客入力・販売・管理専用の帯）', async () => {
    mount({});
    await waitFor(() => expect(screen.getByTestId('counter-strip-operator-input')).toBeTruthy());
    cleanup();
    for (const [session, extra] of [
      [{ displayJson: '{"mode":"PURCHASE"}' }, {}],
      [{ displayJson: '{"idExitRoute":"CUSTOMER_INPUT"}' }, {}],
      [{ mode: 'SALE' }, {}],
      [{}, { managementOnly: true }],
    ] as const) {
      mount(session as Record<string, unknown>, extra);
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.queryByTestId('counter-strip-operator-input'), JSON.stringify(session)).toBeNull();
      cleanup();
    }
  });

  it('🔴 署名の後・証明書を読んだ後は出ない（署名後は置き換えられない）', async () => {
    for (const session of [{ signedAt: '2026-10-07T10:00:00' }, { intakeId: 9 }]) {
      mount(session);
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.queryByTestId('counter-strip-operator-input'), JSON.stringify(session)).toBeNull();
      cleanup();
    }
  });

  it('釦から窓を開き、埋めて送ると API へ整形した body を渡し、成功を言って窓を閉じる', async () => {
    mount({});
    fireEvent.click(await screen.findByTestId('counter-strip-operator-input'));
    fill();
    fireEvent.click(screen.getByTestId('counter-operator-input-send'));
    await waitFor(() => expect(state.transcribe).toHaveBeenCalledWith('s1',
      { name: '合成 次郎', address: '合成県合成市1-2-3', phone: '090-0000-0001', age: '41', registrationKind: 'INDIVIDUAL' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('iPad へ送りました。お客様の確認・ご署名を待ちます'));
    await waitFor(() => expect(screen.queryByTestId('counter-operator-input')).toBeNull());
  });

  it('送信に失敗したら窓は開いたまま・入力は残り、エラーを出す', async () => {
    state.transcribe = vi.fn(async () => { throw new Error('boom'); });
    mount({});
    fireEvent.click(await screen.findByTestId('counter-strip-operator-input'));
    fill();
    fireEvent.click(screen.getByTestId('counter-operator-input-send'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByTestId('counter-operator-input')).toBeTruthy();
    expect((screen.getByTestId('counter-operator-input-name') as HTMLInputElement).value).toBe('合成 次郎');
  });

  it('送信済みの受付は釦が「送信済み・修正可」になり、窓は前回の値で開く', async () => {
    mount({
      displayJson: '{"idExitRoute":"OPERATOR_INPUT","operatorTranscription":{"version":"v1","operatorName":"合成担当者"}}',
      submittedJson: '{"declared":{"name":"合成 次郎","address":"合成県","phone":"090-0000-0001","age":"41"}}',
    });
    const button = await screen.findByTestId('counter-strip-operator-input');
    expect(button.textContent).toContain('送信済み');
    fireEvent.click(button);
    expect((screen.getByTestId('counter-operator-input-name') as HTMLInputElement).value).toBe('合成 次郎');
  });

  it('「操作員が手で入力する」を選ぶと、道を iPad へ伝えた直後に入力窓が開く', async () => {
    const pick = vi.fn(async () => undefined);
    mount({ displayJson: '{"mode":"PURCHASE"}' }, { onPickIdExit: pick });
    fireEvent.click(await screen.findByTestId('counter-strip-id-exit'));
    fireEvent.click(screen.getByTestId('counter-idexit-operator'));
    await waitFor(() => expect(pick).toHaveBeenCalledWith('OPERATOR_INPUT'));
    // 受付の読み直しで道が反映されるまでは釦が無いので、窓は「選んだ直後に開く」状態から出てくる
    state.session = { ...base };
    await waitFor(() => expect(screen.getByTestId('counter-operator-input')).toBeTruthy(), { timeout: 4000 });
  });
});

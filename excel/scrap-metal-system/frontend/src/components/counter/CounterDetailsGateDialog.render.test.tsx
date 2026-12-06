// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn(async () => undefined);
vi.mock('../../api/counter', () => ({ postVerbalConfirmation: (...a: unknown[]) => post(...(a as [])) }));

import CounterDetailsGateDialog from './CounterDetailsGateDialog';
import { COUNTER_GATE_EVENT, COUNTER_PUSH_DETAILS_EVENT, type CounterPushDetailsRequest } from '../../utils/counterDetailsGate';

/**
 * 🔴 門に止められたときの窓（草稿 J・大王 2026-09-27・0 の決定「護栏には出口」）。
 * HTTP の窓口が投げる出来事だけで開き、2 つの出口を出すこと。
 */
function gate() {
  act(() => {
    window.dispatchEvent(new CustomEvent(COUNTER_GATE_EVENT, {
      detail: { slipId: 42, message: 'お客様が確認した金額（¥20,000）と伝票の金額（¥25,000）が違います。', confirmedTotal: 20000, slipTotal: 25000 },
    }));
  });
}

describe('CounterDetailsGateDialog', () => {
  afterEach(() => { cleanup(); post.mockClear(); });

  it('出来事が来るまでは何も出さない。来たら理由と 2 つの金額を出す', () => {
    render(<CounterDetailsGateDialog />);
    expect(screen.queryByTestId('counter-gate')).toBeNull();
    gate();
    expect(screen.getByTestId('counter-gate').textContent).toContain('¥25,000');
    expect(screen.getByTestId('counter-gate-amounts').textContent).toContain('20,000');
    expect(screen.getByTestId('counter-gate-amounts').textContent).toContain('25,000');
  });

  it('「明細を送る」はその伝票を開いているタブへ頼む（受け取られれば窓を閉じる）', () => {
    render(<CounterDetailsGateDialog />);
    gate();
    const seen: CounterPushDetailsRequest[] = [];
    const onPush = (e: Event) => {
      const r = (e as CustomEvent<CounterPushDetailsRequest>).detail;
      seen.push({ ...r });
      r.handled = true;
    };
    window.addEventListener(COUNTER_PUSH_DETAILS_EVENT, onPush);
    fireEvent.click(screen.getByTestId('counter-gate-push'));
    window.removeEventListener(COUNTER_PUSH_DETAILS_EVENT, onPush);
    expect(seen).toEqual([{ slipId: 42, handled: false }]);
    expect(screen.queryByTestId('counter-gate')).toBeNull();
  });

  it('🔴 口頭確認: 理由を選ぶまで記録できない・「その他」は備考が要る・記録すると伝票・理由・備考を送る', async () => {
    render(<CounterDetailsGateDialog />);
    gate();
    fireEvent.click(screen.getByTestId('counter-gate-verbal'));
    const record = screen.getByTestId('counter-gate-record') as HTMLButtonElement;
    expect(record.disabled).toBe(true);

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    fireEvent.click(radios[2]);                       // その他
    expect(record.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('counter-gate-note'), { target: { value: '電話で了承' } });
    expect(record.disabled).toBe(false);

    fireEvent.click(record);
    await waitFor(() => expect(post).toHaveBeenCalledWith(42, 'OTHER', '電話で了承'));
    await waitFor(() => expect(screen.queryByTestId('counter-gate-verbal-form')).toBeNull());
  });
});

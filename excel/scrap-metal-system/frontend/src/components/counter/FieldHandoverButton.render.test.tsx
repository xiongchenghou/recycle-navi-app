// @vitest-environment jsdom
// 外場が送信して戻った PC 発の来場を、同じ来場のまま外場へもう一度回す（大王 10-27 問答卡・裁定 147）
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useFieldHandoverStore } from '../../stores/useFieldHandoverStore';
import { useFieldTerminalBannerStore } from '../../stores/useFieldTerminalBannerStore';
import type { FieldWorkRef, SlipTabState } from '../../types';

const returnTabToField = vi.hoisted(() => vi.fn());
const handoverFromPc = vi.hoisted(() => vi.fn());
vi.mock('../../utils/fieldLaunchActions', () => ({ returnTabToField }));
vi.mock('../../api/fieldSharedWork', () => ({ fieldSharedWorkApi: { handoverFromPc } }));
import FieldHandoverButton from './FieldHandoverButton';

const tabOf = (fieldWork: Partial<FieldWorkRef>) => ({
  id: 't1', slipType: 'PURCHASE', plateNo: '1234', items: [],
  fieldWork: { workId: 'w1', shiftId: 's1', origin: 'PC', handedOverAt: 1000, ...fieldWork },
}) as unknown as SlipTabState;
const button = () => screen.getByTestId('field-handover') as HTMLButtonElement;
// 開単頁の輪詢が入れる外場端末の状況（つながっている台数だけ使う）
// 帯の fieldStatus は OCR の班が閉じていれば null のまま —— 釦は fieldTerminalConnected だけを見る（Codex #1207 指摘）
const connectTerminals = (n: number | null) => useFieldTerminalBannerStore.setState({
  fieldStatus: null, fieldTerminalConnected: n == null ? null : n > 0,
});

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useFieldHandoverStore.setState({ target: { shiftId: 's1', deviceKey: 'k1' } });
  connectTerminals(1);
  returnTabToField.mockResolvedValue('ok');
});
afterEach(cleanup);

describe('「もう一度外場へ」', () => {
  it('外場が送信した後は押せる。押すと同じ来場を外場へ戻す（新しい来場は作らない）', async () => {
    render(<FieldHandoverButton tab={tabOf({ fieldSent: true })} />);
    expect(button().dataset.face).toBe('again');
    expect(button().disabled).toBe(false);
    expect(button().textContent).toContain('もう一度外場へ');
    fireEvent.click(button());
    await waitFor(() => expect(returnTabToField).toHaveBeenCalledWith('t1'));
    expect(handoverFromPc).not.toHaveBeenCalled();
  });
  it('外場がまだ量っている間は「外場と共有中」のまま（押す釦は無い）', () => {
    render(<FieldHandoverButton tab={tabOf({ fieldSent: false })} />);
    expect(screen.queryByTestId('field-handover')).toBeNull();
    expect(screen.getByTestId('field-handover-shared')).toBeTruthy();
  });
});

describe('外場端末がつながっていないときは回さない（大王 10-30）', () => {
  const fresh = { id: 't2', slipType: 'PURCHASE', plateNo: '12', items: [] } as unknown as SlipTabState;
  it('つながっている → 押せる「外場へ回す」', () => {
    render(<FieldHandoverButton tab={fresh} />);
    expect(button().dataset.face).toBe('ready');
    expect(button().disabled).toBe(false);
  });
  it('0 台 → 同じ枠のまま灰色で押せず、理由を出す。押しても回さない', () => {
    connectTerminals(0);
    render(<FieldHandoverButton tab={fresh} />);
    expect(button().dataset.face).toBe('noTerminal');
    expect(button().disabled).toBe(true);
    expect(button().textContent).toContain('外場の端末がつながっていません');
    expect(screen.getByTestId('field-handover-slot').className).toContain('w-[150px]');
    fireEvent.click(button());
    expect(handoverFromPc).not.toHaveBeenCalled();
  });
  it('状況がまだ分からない（読めない）間もつながっていない扱い', () => {
    connectTerminals(null);
    render(<FieldHandoverButton tab={fresh} />);
    expect(button().dataset.face).toBe('noTerminal');
  });
  it('「もう一度外場へ」も 0 台なら押せない', () => {
    connectTerminals(0);
    render(<FieldHandoverButton tab={tabOf({ fieldSent: true })} />);
    expect(button().dataset.face).toBe('noTerminal');
    fireEvent.click(button());
    expect(returnTabToField).not.toHaveBeenCalled();
  });
});

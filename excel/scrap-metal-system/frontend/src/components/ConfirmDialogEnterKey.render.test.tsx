// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmSlip = vi.hoisted(() => vi.fn());
const confirmSaleRecord = vi.hoisted(() => vi.fn());
vi.mock('../api/cashManagement', () => ({ cashApi: { confirmSlip: (...a: unknown[]) => confirmSlip(...a) } }));
vi.mock('../api/slips', () => ({ slipApi: { confirmSaleRecord: (...a: unknown[]) => confirmSaleRecord(...a) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

import LedgerConfirmDialog from './LedgerConfirmDialog';
import SaleRecordConfirmDialog from './SaleRecordConfirmDialog';
import { ENTER_CONFIRM_GUARD_MS } from '../hooks/useEnterToConfirm';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 帳簿へ載せる確認は Enter で確定できる（大王 2026-10-18「记入出纳账按钮…按回车键就能确认」）。
 * 開く前の Enter・キーリピート・処理中の Enter では送らない（二重記入を作らない）。
 */
const cases = [
  {
    name: '出納帳へ記入',
    api: confirmSlip,
    renderIt: () => render(<LedgerConfirmDialog slipId={9} slipNo={100035} onClose={() => {}}
      totalAmount={12000} slipType="PURCHASE" slipStatus="PRINTED" paymentMethod="CASH" />),
  },
  {
    name: '売鉄記録へ記入',
    api: confirmSaleRecord,
    renderIt: () => render(<SaleRecordConfirmDialog slipId={9} slipNo={100035} onClose={() => {}} />),
  },
];

let now = 1_000_000;
const pressEnter = (init: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter', ...init });

describe.each(cases)('$name — Enter で確定', ({ name, api, renderIt }) => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    confirmSlip.mockResolvedValue({ data: {} });
    confirmSaleRecord.mockResolvedValue({ data: { status: 'CREATED', version: 2 } });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); confirmSlip.mockReset(); confirmSaleRecord.mockReset(); });

  it('開いたら主ボタンに焦点があり、保護期間の後の Enter で 1 回だけ送る', async () => {
    renderIt();
    expect(document.activeElement).toBe(screen.getByRole('button', { name }));
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    expect(api).toHaveBeenCalledWith(9);
  });

  it('開いた直後の Enter（前の画面の確定の続き）とキーリピートは送らない', async () => {
    renderIt();
    pressEnter();
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter({ repeat: true });
    await act(async () => { await Promise.resolve(); });
    expect(api).not.toHaveBeenCalled();
  });

  it('IME 変換中の Enter は送らない', async () => {
    renderIt();
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter({ isComposing: true });
    pressEnter({ keyCode: 229 });                // Safari／iPad の変換確定（isComposing は false で来る）
    await act(async () => { await Promise.resolve(); });
    expect(api).not.toHaveBeenCalled();
  });

  it('処理中にもう一度 Enter を押しても 2 回目は送らない', async () => {
    let release!: (v: unknown) => void;
    api.mockReturnValue(new Promise(r => { release = r; }));
    renderIt();
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter();
    pressEnter();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    pressEnter();
    await act(async () => { await Promise.resolve(); });
    expect(api).toHaveBeenCalledTimes(1);
    await act(async () => { release({ data: { status: 'CREATED' } }); });
  });

  it('焦点を「あとで」側へ移して Enter を押したら確定しない', async () => {
    renderIt();
    now += ENTER_CONFIRM_GUARD_MS;
    const buttons = screen.getAllByRole('button');
    const skip = buttons.find(b => b.textContent !== name && !b.getAttribute('aria-label'))!;
    skip.focus();
    pressEnter();
    await act(async () => { await Promise.resolve(); });
    expect(api).not.toHaveBeenCalled();
  });

  it('主ボタンの Enter は既定動作（click）を止める —— 止めないと実ブラウザーでは保護期間内・リピートでも click が走る', async () => {
    renderIt();
    const primary = screen.getByRole('button', { name });
    // jsdom は Enter から click を合成しないので、既定動作を止めたか（dispatch の戻り値 false）で見る
    expect(fireEvent.keyDown(primary, { key: 'Enter' })).toBe(false);
    now += ENTER_CONFIRM_GUARD_MS;
    expect(fireEvent.keyDown(primary, { key: 'Enter', repeat: true })).toBe(false);
    await act(async () => { await Promise.resolve(); });
    expect(api).not.toHaveBeenCalled();
  });

  it('焦点がダイアログの外の要素にあるときの Enter は確定せず、その要素の既定動作も止めない', async () => {
    renderIt();
    now += ENTER_CONFIRM_GUARD_MS;
    const outside = document.createElement('div');
    outside.tabIndex = 0;
    document.body.appendChild(outside);
    try {
      outside.focus();
      expect(document.activeElement).toBe(outside);
      expect(fireEvent.keyDown(outside, { key: 'Enter' })).toBe(true);
      await act(async () => { await Promise.resolve(); });
      expect(api).not.toHaveBeenCalled();
    } finally {
      outside.remove();
    }
  });
});

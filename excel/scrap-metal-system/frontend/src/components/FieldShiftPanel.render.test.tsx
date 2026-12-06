// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FieldShiftPanel from './FieldShiftPanel';
import { FieldShiftHttpError, type FieldShiftApi, type OpenedShift } from '../api/fieldShifts';
import type { FieldShift } from '../utils/fieldSharedWorkSnapshot';
import { useLayoutStore } from '../stores/useLayoutStore';

const LIVE_ID = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '22222222-2222-4222-8222-222222222222';
const live = (over: Partial<FieldShift> = {}): FieldShift => ({
  shiftId: LIVE_ID, mode: 'LIVE', shiftState: 'OPEN', openedAt: '2026-10-06T09:00:00+09:00', closedAt: null, ...over,
});

function fakeApi(initial: FieldShift[] = []) {
  let open = [...initial];
  const api = {
    list: vi.fn(async () => [...open]),
    open: vi.fn(async (mode: 'LIVE' | 'TEST'): Promise<OpenedShift> => {
      const existing = open.find((s) => s.mode === mode);
      if (existing) return { shiftId: existing.shiftId, mode, code: '482913' };
      const created = live({ shiftId: mode === 'LIVE' ? LIVE_ID : TEST_ID, mode });
      open = [...open, created];
      return { shiftId: created.shiftId, mode, code: mode === 'LIVE' ? '482913' : '700001' };
    }),
    close: vi.fn(async (id: string) => { open = open.filter((s) => s.shiftId !== id); }),
  } satisfies FieldShiftApi;
  return api;
}
const row = (mode: string) => document.querySelector<HTMLElement>(`[data-field-shift-mode="${mode}"]`)!;

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('外場シフトの開閉（PC）', () => {
  it('開いているシフトが無ければ「開いていません」と「開く」だけが出る', async () => {
    render(<FieldShiftPanel api={fakeApi()} />);
    await waitFor(() => expect(within(row('LIVE')).getByRole('status').textContent).toBe('開いていません'));
    expect(within(row('LIVE')).getByRole('button', { name: /開く/ })).toBeTruthy();
    expect(within(row('LIVE')).queryByRole('button', { name: '閉じる' })).toBeNull();
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
  });

  it('開くと 6 桁のコードが大きく出て、状態は進行中になる（午前 0 時の自動終了も案内）', async () => {
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<FieldShiftPanel api={api} onChanged={onChanged} />);
    await waitFor(() => screen.getByText('営業'));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(document.querySelector('[data-field-shift-code]')?.textContent).toContain('482913'));
    expect(api.open).toHaveBeenCalledWith('LIVE');
    await waitFor(() => expect(within(row('LIVE')).getByRole('status').textContent).toContain('進行中'));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/午前 0 時/)).toBeTruthy();
  });

  it('🔴「未登録の端末を通さない」がオンの営業の班は 6 桁を出さず、登録済みの端末だけと言う（V164）', async () => {
    const api = fakeApi();
    api.open.mockImplementationOnce(async () => ({ shiftId: LIVE_ID, mode: 'LIVE' as const, code: null }));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => screen.getByText('営業'));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(document.querySelector('[data-field-shift-code-registered]')).toBeTruthy());
    expect(document.querySelector('[data-field-shift-code]')!.textContent).not.toMatch(/\d{6}/);
    expect(screen.queryByText('外場の端末でこの 6 桁を入力してください。')).toBeNull();
  });

  it('開いているシフトは「コードを表示」で同じコードを見直せる（一覧はコードを持たない）', async () => {
    const api = fakeApi([live()]);
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => expect(within(row('LIVE')).getByRole('status').textContent).toContain('進行中'));
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: 'コードを表示' }));
    await waitFor(() => expect(document.querySelector('[data-field-shift-code]')?.textContent).toContain('482913'));
    fireEvent.click(screen.getByRole('button', { name: 'コードを隠す' }));
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
  });

  it('閉じるは 2 段階: 最初の押下では API を呼ばず、取り消せる。確定で閉じてコードも消える', async () => {
    const api = fakeApi([live()]);
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: 'コードを表示' }));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: 'コードを表示' }));
    await waitFor(() => document.querySelector('[data-field-shift-code]'));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: '閉じる' }));
    expect(api.close).not.toHaveBeenCalled();
    expect(screen.getByText(/接続が切れます/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(api.close).not.toHaveBeenCalled();
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: '閉じる' }));
    fireEvent.click(screen.getByRole('button', { name: '閉じる（確定）' }));
    await waitFor(() => expect(api.close).toHaveBeenCalledWith(LIVE_ID));
    await waitFor(() => expect(within(row('LIVE')).getByRole('status').textContent).toBe('開いていません'));
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
  });

  it.each([
    ['ja-JP', '閉じる', /また開くと自動でつながり直します。止めるには「登録済み端末」で作廃/],
    ['zh-CN', '关闭', /再次开启时会自动重新连上。要彻底停用，请在「已登记平板」里作废/],
    ['en-US', 'Close', /reconnect automatically.*void it under “Registered tablets”/],
  ] as const)('🔴 営業の回を閉じる確認に「登録済みの端末は自動で戻る・止めるなら作廃」を出す（%s・Q #982）。テストの回には出さない', async (locale, closeLabel, note) => {
    useLayoutStore.setState({ locale });
    render(<FieldShiftPanel api={fakeApi([live(), live({ shiftId: TEST_ID, mode: 'TEST' })])} />);
    await waitFor(() => within(row('TEST')).getByRole('button', { name: closeLabel }));
    fireEvent.click(within(row('TEST')).getByRole('button', { name: closeLabel }));
    expect(within(row('TEST')).queryByText(note)).toBeNull();
    expect(document.querySelector('[data-field-shift-close-registered]')).toBeNull();
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: closeLabel }));
    expect(within(row('LIVE')).getByText(note)).toBeTruthy();
    expect(row('LIVE').querySelector('[data-field-shift-close-registered]')).toBeTruthy();
  });

  it('営業とテストは別々に開ける（テストの閉じるは営業に触れない）', async () => {
    const api = fakeApi([live()]);
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: 'コードを表示' }));
    fireEvent.click(within(row('TEST')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(document.querySelector('[data-field-shift-code]')?.textContent).toContain('700001'));
    expect(api.open).toHaveBeenCalledWith('TEST');
    fireEvent.click(within(row('TEST')).getByRole('button', { name: '閉じる' }));
    fireEvent.click(screen.getByRole('button', { name: '閉じる（確定）' }));
    await waitFor(() => expect(api.close).toHaveBeenCalledWith(TEST_ID));
    expect(api.close).not.toHaveBeenCalledWith(LIVE_ID);
    await waitFor(() => expect(within(row('LIVE')).getByRole('status').textContent).toContain('進行中'));
  });

  it('処理中は他の操作を受け付けない（二重押しで 2 回呼ばない）', async () => {
    const api = fakeApi();
    let release!: () => void;
    api.open.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ shiftId: LIVE_ID, mode: 'LIVE', code: '482913' });
    }));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
    const button = within(row('LIVE')).getByRole('button', { name: /開く/ });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(within(row('TEST')).getByRole('button', { name: /開く/ }));
    expect(api.open).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    await waitFor(() => document.querySelector('[data-field-shift-code]'));
  });

  it.each([
    [403, 'この操作の権限がありません'],
    [503, 'いまコードを発行できません'],
    [500, '通信または処理に失敗しました'],
  ])('開くのが %i で失敗したら理由を出し、コードは出さない', async (status, text) => {
    const api = fakeApi();
    api.open.mockRejectedValueOnce(new FieldShiftHttpError(status));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(text));
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
  });

  it('閉じるが 404（既に閉じている）なら案内して、状態を読み直す', async () => {
    const api = fakeApi([live()]);
    api.close.mockRejectedValueOnce(new FieldShiftHttpError(404));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: '閉じる' }));
    const before = api.list.mock.calls.length;
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: '閉じる' }));
    fireEvent.click(screen.getByRole('button', { name: '閉じる（確定）' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('既に閉じている'));
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(before));
  });

  it('一覧が読めないときは「もう一度読み込む」だけ出し、開くボタンは出さない', async () => {
    const api = fakeApi();
    api.list.mockRejectedValueOnce(new FieldShiftHttpError(403));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /開く/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度読み込む' }));
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
  });

  it.each([
    ['zh-CN', '外场班次（连接码）', '开启（生成码）'],
    ['en-US', 'Field shift (connection code)', 'Open (issue code)'],
  ] as const)('%s でも画面が出る', async (locale, title, openLabel) => {
    useLayoutStore.setState({ locale });
    render(<FieldShiftPanel api={fakeApi()} />);
    await waitFor(() => screen.getByText(title));
    expect(within(row('LIVE')).getByRole('button', { name: openLabel })).toBeTruthy();
  });
});

describe('開く成功の後に一覧の読み直しだけ失敗したとき', () => {
  it('コードは見せたまま「発行はできた・読み直しだけ失敗」と言い、「発行できません」とは言わない。再読み込みの釦がある', async () => {
    const api = fakeApi();
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
    api.list.mockRejectedValueOnce(new FieldShiftHttpError(503));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('状態の読み直しだけ失敗'));
    expect(screen.queryByText(/いまコードを発行できません/)).toBeNull();
    expect(document.querySelector('[data-field-shift-code]')?.textContent).toContain('482913');
    fireEvent.click(screen.getByRole('button', { name: 'もう一度読み込む' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('外場機能が閉じている（後端が 404）とき', () => {
  const OFF = '外場連携は現在無効です';
  it('一覧が 404: 「無効です」を言い、開く／コード／閉じる／使い方の案内を出さない（誤って押させない）', async () => {
    const api = fakeApi();
    api.list.mockRejectedValue(new FieldShiftHttpError(404));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => expect(screen.getByText(OFF)).toBeTruthy());
    expect(document.querySelector('[data-field-disabled]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /開く/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'コードを表示' })).toBeNull();
    expect(document.querySelector('[data-field-shift-mode]')).toBeNull();
    expect(screen.queryByText(/6 桁のコードを入力して接続/)).toBeNull();
    expect(screen.queryByText(/午前 0 時/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull(); // 赤い失敗表示ではなく、状態の説明
    expect(screen.queryByText('読み込み中', { exact: false })).toBeNull(); // 転圈・読込中のままでもない
  });

  it('「もう一度確認する」で再確認でき、有効になっていれば通常のパネルに戻る', async () => {
    const api = fakeApi();
    api.list.mockRejectedValueOnce(new FieldShiftHttpError(404));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => screen.getByText(OFF));
    fireEvent.click(screen.getByRole('button', { name: 'もう一度確認する' }));
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
    expect(screen.queryByText(OFF)).toBeNull();
  });

  it('開くが 404（操作中に外場機能が閉じた）でも「無効です」。コードは出ず、「既に閉じている」とは言わない', async () => {
    const api = fakeApi();
    api.open.mockRejectedValueOnce(new FieldShiftHttpError(404));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(screen.getByText(OFF)).toBeTruthy());
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
    expect(screen.queryByText(/既に閉じている/)).toBeNull();
    expect(screen.queryByRole('button', { name: /開く/ })).toBeNull();
  });

  it('コードを出した直後に機能が閉じられたら（読み直しが 404）、残っていたコードも隠す（使えないコードを見せない）', async () => {
    const api = fakeApi();
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: /開く/ }));
    api.list.mockRejectedValue(new FieldShiftHttpError(404)); // 開く成功後の読み直しから無効になる
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(screen.getByText(OFF)).toBeTruthy());
    expect(document.querySelector('[data-field-shift-code]')).toBeNull();
    expect(screen.queryByText('482913')).toBeNull();
  });

  it('閉じるの 404 は従来どおり「既に閉じているか他の人のシフト」（無効とは別）', async () => {
    const api = fakeApi([live()]);
    api.close.mockRejectedValueOnce(new FieldShiftHttpError(404));
    render(<FieldShiftPanel api={api} />);
    await waitFor(() => within(row('LIVE')).getByRole('button', { name: '閉じる' }));
    fireEvent.click(within(row('LIVE')).getByRole('button', { name: '閉じる' }));
    fireEvent.click(screen.getByRole('button', { name: '閉じる（確定）' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('既に閉じている'));
    expect(screen.queryByText(OFF)).toBeNull();
  });
});

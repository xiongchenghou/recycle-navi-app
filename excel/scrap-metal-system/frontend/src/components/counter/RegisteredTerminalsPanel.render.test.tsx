// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  overview: vi.fn(), register: vi.fn(), today: vi.fn(), rekey: vi.fn(), cancel: vi.fn(),
  rename: vi.fn(), revoke: vi.fn(), cut: vi.fn(), require: vi.fn(),
}));
vi.mock('../../api/counterTerminals', () => ({
  getTerminalOverview: api.overview, issueRegisterCode: api.register, issueTodayCode: api.today,
  issueRekeyCode: api.rekey, cancelTerminalCode: api.cancel, renameTerminal: api.rename,
  revokeTerminal: api.revoke, cutTodayTerminal: api.cut, setRequireRegistered: api.require,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import RegisteredTerminalsPanel from './RegisteredTerminalsPanel';
import { useAuthStore } from '../../stores/useAuthStore';
import { useLayoutStore } from '../../stores/useLayoutStore';

const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const NOW = new Date('2026-10-19T09:02:48');
const OVERVIEW = {
  purpose: 'OCR', requireRegistered: false,
  terminals: [
    { id: 't1', purpose: 'OCR', name: 'OCR iPad（受付）', status: 'ACTIVE', connected: true,
      registeredAt: '2026-10-02T17:05:00', registeredBy: '店長B', lastSeenAt: '2026-10-19T09:02:00' },
    { id: 't2', purpose: 'OCR', name: 'OCR iPad（予備）', status: 'ACTIVE', connected: false,
      registeredAt: '2026-10-02T17:08:00', lastSeenAt: '2026-10-18T17:30:00' },
    { id: 't3', purpose: 'OCR', name: '古い iPad', status: 'REVOKED', connected: false,
      registeredAt: '2026-09-28T10:00:00', revokedAt: '2026-10-19T08:00:00', revokedBy: '店長A' },
  ],
  todayOnly: [{ id: 'd1', name: '臨時：受付', joinedAt: '2026-10-19T08:40:00', lastSeenAt: '2026-10-19T09:01:00', connected: true }],
  openCodes: [],
};
const EMPTY_FIELD = { purpose: 'FIELD', requireRegistered: false, terminals: [], todayOnly: [], openCodes: [] };
/** 用途ごとの一覧（後端は OCR と FIELD を別々に返す） */
const serve = (ocr: unknown, field: unknown = EMPTY_FIELD) =>
  api.overview.mockImplementation(async (purpose: string) => (purpose === 'FIELD' ? field : ocr));
const asRole = (role: string) => useAuthStore.setState({ role } as Partial<ReturnType<typeof useAuthStore.getState>>);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(NOW);
  useLayoutStore.setState({ locale: 'ja-JP' });
  Object.values(api).forEach((f) => f.mockReset());
  toast.success.mockReset();
  toast.error.mockReset();
  serve(OVERVIEW);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('登録済み端末（大王 2026-10-19 草稿 v2）', () => {
  it('一覧: 使える端末（名前順）→ 作廃済み（灰色・取り消し線・いつ誰が）→ 今日だけ', async () => {
    asRole('ADMIN');
    render(<RegisteredTerminalsPanel />);
    await flush();
    const rows = screen.getAllByTestId('registered-terminal-row');
    expect(rows.map((r) => r.dataset.status)).toEqual(['connected', 'waiting', 'revoked']);
    expect(within(rows[0]).getByText('● 接続中')).toBeTruthy();
    expect(within(rows[1]).getByText('待機（電源オフ？）')).toBeTruthy();
    expect(within(rows[2]).getByText('今日 08:00 作廃・店長A')).toBeTruthy();
    expect(within(rows[2]).queryByRole('button')).toBeNull();
    // 登録の欄は「いつ・誰が」（誰が端末を足したか辿れる・Q 査読 #981）
    expect(within(rows[0]).getByTestId('registered-terminal-registered').textContent).toBe('10/2 17:05 店長B');
    expect(within(screen.getByTestId('registered-terminal-today-row')).getByText('今日だけ・深夜 0 時で切れる')).toBeTruthy();
  });

  it('🔴 操作員: 登録・名前・鍵・作廃・「通さない」の釦は出さない。今日だけのコードと今すぐ切るは出す', async () => {
    asRole('OPERATOR');
    render(<RegisteredTerminalsPanel />);
    await flush();
    expect(screen.queryByTestId('registered-terminals-register')).toBeNull();
    expect(screen.queryByTestId('registered-terminal-revoke')).toBeNull();
    expect(screen.queryByText('名前を変える')).toBeNull();
    expect(screen.queryByTestId('registered-terminals-require')).toBeNull();
    expect(screen.getByTestId('registered-terminals-today')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('registered-terminal-today-row')).getByRole('button', { name: '今すぐ切る' }));
    await flush();
    expect(api.cut).toHaveBeenCalledWith('d1', 'OCR');
  });

  it('🔴 出したコードはその場でだけ数字が見える（再読込では番号が来ない）。残り時間と取り消し', async () => {
    asRole('ADMIN');
    const code = { id: 'c1', purpose: 'OCR', kind: 'REGISTER', code: '482913', expiresAt: '2026-10-19T09:12:00' };
    api.register.mockResolvedValue(code);
    render(<RegisteredTerminalsPanel />);
    await flush();
    serve({ ...OVERVIEW, openCodes: [{ ...code, code: undefined, issuedBy: '店長A' }] });
    fireEvent.click(screen.getByTestId('registered-terminals-register'));
    fireEvent.click(screen.getByTestId('registered-terminals-purpose-ocr'));
    await flush();
    expect(api.register).toHaveBeenCalledWith('OCR');
    const card = screen.getByTestId('registered-terminals-code');
    expect(card.dataset.kind).toBe('REGISTER');
    expect(within(card).getByTestId('registered-terminals-code-digits').textContent).toBe('482 913');
    expect(within(card).getByText('残り 9:12')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: '取り消す' }));
    await flush();
    expect(api.cancel).toHaveBeenCalledWith('c1');
  });

  it('別の画面で出したコードは数字を出さず「取り消して出し直す」と言う。切れたコードは消える', async () => {
    asRole('OPERATOR');
    serve({ ...OVERVIEW, openCodes: [
      { id: 'c2', purpose: 'OCR', kind: 'TODAY', expiresAt: '2026-10-19T09:05:00' },
      { id: 'c3', purpose: 'OCR', kind: 'TODAY', expiresAt: '2026-10-19T09:00:00' },
    ] });
    render(<RegisteredTerminalsPanel />);
    await flush();
    const cards = screen.getAllByTestId('registered-terminals-code');
    expect(cards).toHaveLength(1);
    expect(within(cards[0]).queryByTestId('registered-terminals-code-digits')).toBeNull();
    expect(within(cards[0]).getByText(/取り消して出し直してください/)).toBeTruthy();
  });

  it('🔴 作廃は確かめてから。キャンセルなら作廃しない', async () => {
    asRole('ADMIN');
    render(<RegisteredTerminalsPanel />);
    await flush();
    fireEvent.click(screen.getAllByTestId('registered-terminal-revoke')[1]);
    expect(screen.getByText('「OCR iPad（予備）」を作廃しますか？')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(api.revoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByTestId('registered-terminal-revoke')[1]);
    fireEvent.click(screen.getByTestId('registered-terminal-revoke-confirm'));
    await flush();
    expect(api.revoke).toHaveBeenCalledWith('t2');
  });

  it('新しく登録された端末を知らせる。開いた時に在った端末は知らせない', async () => {
    asRole('ADMIN');
    render(<RegisteredTerminalsPanel />);
    await flush();
    expect(toast.success).not.toHaveBeenCalled();
    serve({ ...OVERVIEW, terminals: [...OVERVIEW.terminals,
      { id: 't4', purpose: 'OCR', name: 'OCR iPad（2 台目）', status: 'ACTIVE', connected: false, registeredAt: '2026-10-19T09:02:30' }] });
    await act(async () => { vi.advanceTimersByTime(5_000); });
    await flush();
    expect(toast.success).toHaveBeenCalledWith('✓ 新しい端末「OCR iPad（2 台目）」が登録されました（09:02）');
  });

  it('「未登録の端末を通さない」を ADMIN が切り替えられる', async () => {
    asRole('ADMIN');
    render(<RegisteredTerminalsPanel />);
    await flush();
    const box = within(screen.getByTestId('registered-terminals-require')).getByRole('checkbox') as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await flush();
    expect(api.require).toHaveBeenCalledWith(true);
  });

  describe('外場（DT3）も同じ一覧に（2.2・1.1 と分担 b）', () => {
    const FIELD = {
      purpose: 'FIELD', requireRegistered: false,
      terminals: [{ id: 'f1', purpose: 'FIELD', name: '外場 DT3', status: 'ACTIVE', connected: true,
        registeredAt: '2026-10-19T08:30:00', registeredBy: '店長A', lastSeenAt: '2026-10-19T09:02:00' }],
      todayOnly: [{ id: 'fd1', name: '臨時：外場', joinedAt: '2026-10-19T08:50:00', connected: true }],
      openCodes: [{ id: 'fc1', purpose: 'FIELD', kind: 'TODAY', expiresAt: '2026-10-19T09:10:00' }],
    };

    it('🔴 両方の一覧を読み、種類の欄に OCR／外場を出す', async () => {
      asRole('ADMIN');
      serve(OVERVIEW, FIELD);
      render(<RegisteredTerminalsPanel />);
      await flush();
      expect(api.overview.mock.calls.map((c) => c[0]).sort()).toEqual(['FIELD', 'OCR']);
      const field = screen.getAllByTestId('registered-terminal-row').find((r) => r.dataset.purpose === 'FIELD')!;
      expect(within(field).getByText('外場 DT3')).toBeTruthy();
      expect(within(field).getByText('外場')).toBeTruthy();
      const ocr = screen.getAllByTestId('registered-terminal-row').find((r) => r.dataset.purpose === 'OCR')!;
      expect(within(ocr).getByText('OCR')).toBeTruthy();
      const todays = screen.getAllByTestId('registered-terminal-today-row');
      expect(todays.map((r) => r.dataset.purpose)).toEqual(['OCR', 'FIELD']);
      expect(within(todays[1]).getByText('外場・今日だけ')).toBeTruthy();
      const card = screen.getByTestId('registered-terminals-code');
      expect(card.dataset.purpose).toBe('FIELD');
      expect(within(card).getByText(/外場・今日だけ/)).toBeTruthy();
    });

    it('🔴 外場の行に名乗った前端の版を出す・来ていなければ「—」で 1 行を取っておく（裁定 111）・OCR の行には出さない（11-13 DT3）', async () => {
      asRole('OPERATOR');
      const two = { ...FIELD, terminals: [
        { ...FIELD.terminals[0], appVersion: 'b2026-11-13.1012.g31f6-2c4' },
        { ...FIELD.terminals[0], id: 'f2', name: '外場 予備', connected: false },
      ] };
      serve(OVERVIEW, two);
      render(<RegisteredTerminalsPanel />);
      await flush();
      const rows = screen.getAllByTestId('registered-terminal-row');
      const dt3 = rows.find((r) => r.textContent?.includes('外場 DT3'))!;
      const spare = rows.find((r) => r.textContent?.includes('外場 予備'))!;
      expect(within(dt3).getByTestId('registered-terminal-app-version').textContent).toBe('版 b2026-11-13.1012.g31f6-2c4');
      expect(within(spare).getByTestId('registered-terminal-app-version').textContent).toBe('版 —');
      for (const ocr of rows.filter((r) => r.dataset.purpose === 'OCR')) {
        expect(within(ocr).queryByTestId('registered-terminal-app-version')).toBeNull();
      }
    });

    it('🔴 コードは先にどちらの端末かを選んで出す（外場を選べば外場のコード）・キャンセルなら出さない', async () => {
      asRole('OPERATOR');
      api.today.mockResolvedValue({ id: 'fc2', purpose: 'FIELD', kind: 'TODAY', code: '551204', expiresAt: '2026-10-19T09:12:00' });
      render(<RegisteredTerminalsPanel />);
      await flush();
      fireEvent.click(screen.getByTestId('registered-terminals-today'));
      expect(screen.getByText('どの端末のコードを出しますか？')).toBeTruthy();
      fireEvent.click(within(screen.getByTestId('registered-terminals-purpose')).getByRole('button', { name: 'キャンセル' }));
      expect(screen.queryByTestId('registered-terminals-purpose')).toBeNull();
      expect(api.today).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('registered-terminals-today'));
      fireEvent.click(screen.getByTestId('registered-terminals-purpose-field'));
      await flush();
      expect(api.today).toHaveBeenCalledWith('FIELD');
      expect(api.register).not.toHaveBeenCalled();
    });

    it('🔴 外場（DT3）も登録のコードを出せる（外場の平板が鍵で入れるようになった・草稿 v1 ⑤〜⑨）', async () => {
      asRole('ADMIN');
      const code = { id: 'fc3', purpose: 'FIELD', kind: 'REGISTER', code: '660011', expiresAt: '2026-10-19T09:12:00' };
      api.register.mockResolvedValue(code);
      render(<RegisteredTerminalsPanel />);
      await flush();
      serve(OVERVIEW, { ...EMPTY_FIELD, openCodes: [{ ...code, code: undefined, issuedBy: '店長A' }] });
      fireEvent.click(screen.getByTestId('registered-terminals-register'));
      const field = screen.getByTestId('registered-terminals-purpose-field') as HTMLButtonElement;
      expect(field.disabled).toBe(false);
      fireEvent.click(field);
      await flush();
      expect(api.register).toHaveBeenCalledWith('FIELD');
      expect(within(screen.getByTestId('registered-terminals-code')).getByTestId('registered-terminals-code-digits').textContent).toBe('660 011');
      expect(screen.queryByText(/外場（DT3）はまだこの設定に従いません/)).toBeNull();
    });

    it('🔴 鍵の作り直し・今日だけを切るは、その行の用途で送る', async () => {
      asRole('ADMIN');
      serve(OVERVIEW, FIELD);
      api.rekey.mockResolvedValue({ id: 'fc3', purpose: 'FIELD', kind: 'REKEY', code: '100200', targetTerminalId: 'f1', expiresAt: '2026-10-19T09:12:00' });
      render(<RegisteredTerminalsPanel />);
      await flush();
      const field = screen.getAllByTestId('registered-terminal-row').find((r) => r.dataset.purpose === 'FIELD')!;
      fireEvent.click(within(field).getByRole('button', { name: '鍵を作り直す' }));
      await flush();
      expect(api.rekey).toHaveBeenCalledWith('f1', 'FIELD');
      const todayField = screen.getAllByTestId('registered-terminal-today-row').find((r) => r.dataset.purpose === 'FIELD')!;
      fireEvent.click(within(todayField).getByRole('button', { name: '今すぐ切る' }));
      await flush();
      expect(api.cut).toHaveBeenCalledWith('fd1', 'FIELD');
    });

    it('外場の一覧が読めなくても OCR は出す（帯で知らせる）・「通さない」は 1 つ', async () => {
      asRole('ADMIN');
      api.overview.mockImplementation(async (purpose: string) => { if (purpose === 'FIELD') throw new Error('x'); return OVERVIEW; });
      render(<RegisteredTerminalsPanel />);
      await flush();
      expect(screen.getAllByTestId('registered-terminal-row')).toHaveLength(3);
      expect(screen.getByText('登録済み端末を読み込めませんでした')).toBeTruthy();
      expect(screen.getAllByTestId('registered-terminals-require')).toHaveLength(1);
    });
  });
});

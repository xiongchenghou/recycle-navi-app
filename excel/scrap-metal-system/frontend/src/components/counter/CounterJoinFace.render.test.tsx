// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ enter: vi.fn(), code: vi.fn(), enroll: vi.fn() }));
vi.mock('../../api/counterAgent', async (orig) => ({
  ...await orig<typeof import('../../api/counterAgent')>(),
  enterCounterTerminal: api.enter,
  submitCounterCode: api.code,
  enrollCounterTerminal: api.enroll,
}));

import CounterJoinFace from './CounterJoinFace';
import { useLayoutStore } from '../../stores/useLayoutStore';

const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
let storage: Map<string, string>;
const httpError = (status: number, message?: string) =>
  new AxiosError('x', undefined, undefined, undefined,
    { status, data: message ? { message } : {} } as AxiosResponse);
const typeCode = async (code: string) => {
  for (const k of code) fireEvent.click(screen.getByTestId(`counter-join-key-${k}`));
  fireEvent.click(screen.getByTestId('counter-join-key-OK'));
  await flush();
};
const typeName = async (name: string) => {
  fireEvent.change(screen.getByTestId('counter-join-name-input'), { target: { value: name } });
  fireEvent.click(screen.getByTestId('counter-join-name-submit'));
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.enter.mockReset();
  api.code.mockReset();
  api.enroll.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('OCR 平板: 登録済みの端末だけが営業開始で自動につながる（大王 2026-10-19 草稿 v2）', () => {
  it('🔴 未登録の端末は何もできない —— 押すまで鍵盤も出さない・営業中かどうか聞きにも行かない', async () => {
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    await flush();
    expect(screen.getByText('この端末は登録されていません')).toBeTruthy();
    expect(screen.queryByTestId('counter-join-digits')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(api.enter).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    expect(screen.getByTestId('counter-join-digits')).toBeTruthy();
  });

  it('登録済みは「営業開始をお待ちください」で 10 秒ごとに鍵で聞き直し、開いたらつながる', async () => {
    storage.set('counter_terminal_key', 'term1.k');
    storage.set('counter_terminal_name', 'OCR iPad（受付）');
    api.enter.mockResolvedValueOnce({ status: 'WAITING' })
      .mockResolvedValue({ status: 'OPEN', credential: 'cred-1', deviceName: 'OCR iPad（受付）', mode: 'LIVE' });
    const onRegistered = vi.fn();
    render(<CounterJoinFace onRegistered={onRegistered} />);
    await flush();
    expect(screen.getByText('営業開始をお待ちください')).toBeTruthy();
    expect(screen.getByTestId('counter-join-wait-name').textContent).toBe('「OCR iPad（受付）」・登録済み');
    expect(api.enter).toHaveBeenCalledWith('term1.k');
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await flush();
    expect(screen.getByText('● ご利用いただけます')).toBeTruthy();
    expect(onRegistered).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(onRegistered).toHaveBeenCalledWith('cred-1', 'OCR iPad（受付）', 'LIVE');
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(api.enter).toHaveBeenCalledTimes(2);
  });

  it('🔴 鍵が断られた（作廃・作り直し）ら鍵を捨てて未登録へ。通信の揺れでは捨てない', async () => {
    storage.set('counter_terminal_key', 'term1.k');
    api.enter.mockRejectedValueOnce(new Error('offline')).mockRejectedValue(httpError(401));
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    await flush();
    expect(screen.getByText('営業開始をお待ちください')).toBeTruthy();
    expect(storage.get('counter_terminal_key')).toBe('term1.k');
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await flush();
    expect(screen.getByText('この端末は登録されていません')).toBeTruthy();
    expect(storage.has('counter_terminal_key')).toBe(false);
  });

  it('登録: コード → 「登録する」 → 名前 → 「ホーム画面のアイコンから」 → 待ち。鍵を覚える', async () => {
    api.code.mockResolvedValue({ status: 'CHOOSE', codeKind: 'REGISTER' });
    api.enroll.mockResolvedValue({ status: 'WAITING', terminalKey: 'term1.new', terminalName: 'OCR iPad（受付）' });
    api.enter.mockResolvedValue({ status: 'WAITING' });
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    await typeCode('482913');
    expect(api.code).toHaveBeenCalledWith('482913');
    expect(screen.getByText('この端末をどう使いますか？')).toBeTruthy();
    fireEvent.click(screen.getByTestId('counter-join-choose-register'));
    // 🔴 名前は初期値入りでそのまま押せる・空にすると押せない（大王 10-22: 薄い「例」だけの空欄で詰まった）
    expect((screen.getByTestId('counter-join-name-input') as HTMLInputElement).value).toBe('OCR iPad（受付）');
    expect((screen.getByTestId('counter-join-name-submit') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByTestId('counter-join-name-input'), { target: { value: '  ' } });
    expect((screen.getByTestId('counter-join-name-submit') as HTMLButtonElement).disabled).toBe(true);
    await typeName(' OCR iPad（受付） ');
    expect(api.enroll).toHaveBeenCalledWith('482913', 'REGISTER', 'OCR iPad（受付）');
    expect(storage.get('counter_terminal_key')).toBe('term1.new');
    expect(screen.getByTestId('counter-join-done').textContent).toContain('ホーム画面のアイコンから');
    fireEvent.click(screen.getByTestId('counter-join-done-ok'));
    await flush();
    expect(screen.getByText('営業開始をお待ちください')).toBeTruthy();
    expect(api.enter).toHaveBeenCalledWith('term1.new');
  });

  it('同じ名前（409）は名前の画面のまま理由を出す', async () => {
    api.code.mockResolvedValue({ status: 'CHOOSE', codeKind: 'REGISTER' });
    api.enroll.mockRejectedValue(httpError(409, '同じ名前の端末があります'));
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    await typeCode('482913');
    fireEvent.click(screen.getByTestId('counter-join-choose-register'));
    await typeName('OCR iPad（受付）');
    expect(screen.getByTestId('counter-join-name')).toBeTruthy();
    expect(screen.getByTestId('counter-join-error').textContent).toBe('同じ名前の端末があります');
    expect(storage.has('counter_terminal_key')).toBe(false);
  });

  it('🔴 今日だけのコードでは「登録する」を押せない（戻っても押せないまま）', async () => {
    api.code.mockResolvedValue({ status: 'CHOOSE', codeKind: 'TODAY' });
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    await typeCode('111222');
    expect((screen.getByTestId('counter-join-choose-register') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('counter-join-choose-today'));
    fireEvent.click(screen.getByTestId('counter-join-back'));
    expect((screen.getByTestId('counter-join-choose-register') as HTMLButtonElement).disabled).toBe(true);
  });

  it('今日だけ: 名前を付けて、営業前なら待って打ち直し、開いたらつながる。鍵は覚えない', async () => {
    api.code.mockResolvedValue({ status: 'CHOOSE', codeKind: 'TODAY' });
    api.enroll.mockResolvedValueOnce({ status: 'WAITING' })
      .mockResolvedValue({ status: 'OPEN', credential: 'cred-t', deviceName: '臨時：受付', mode: 'LIVE', todayOnly: true });
    const onRegistered = vi.fn();
    render(<CounterJoinFace onRegistered={onRegistered} />);
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    await typeCode('111222');
    fireEvent.click(screen.getByTestId('counter-join-choose-today'));
    await typeName('臨時：受付');
    expect(screen.getByTestId('counter-join-wait-name').textContent).toBe('「臨時：受付」・今日だけ');
    // 今日だけの待ちにテストのコードの釦は出さない
    expect(screen.queryByTestId('counter-join-test-code')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await flush();
    expect(api.enroll).toHaveBeenLastCalledWith('111222', 'TODAY', '臨時：受付');
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(onRegistered).toHaveBeenCalledWith('cred-t', '臨時：受付', 'LIVE');
    expect(storage.has('counter_terminal_key')).toBe(false);
  });

  it('今日だけで待つ間にコードが切れた（404）ら鍵盤へ戻して理由を出す', async () => {
    api.code.mockResolvedValue({ status: 'CHOOSE', codeKind: 'TODAY' });
    api.enroll.mockResolvedValueOnce({ status: 'WAITING' }).mockRejectedValue(httpError(404, 'コードの期限が切れました'));
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    await typeCode('111222');
    fireEvent.click(screen.getByTestId('counter-join-choose-today'));
    await typeName('臨時：受付');
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await flush();
    expect(screen.getByTestId('counter-join-digits')).toBeTruthy();
    expect(screen.getByTestId('counter-join-error').textContent).toBe('コードの期限が切れました');
  });

  it('違うコード（404）は鍵盤のまま後端の一文を出す', async () => {
    api.code.mockRejectedValue(httpError(404, 'コードが違います'));
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    await typeCode('000000');
    expect(screen.getByTestId('counter-join-error').textContent).toBe('コードが違います');
  });

  it('🔴 テストは登録済みの待ち画面の「テストのコード」から今までどおり。鍵盤の間は聞き直さない', async () => {
    storage.set('counter_terminal_key', 'term1.k');
    api.enter.mockResolvedValue({ status: 'WAITING' });
    api.code.mockResolvedValue({ status: 'OPEN', credential: 'cred-t', deviceName: '1 台目', mode: 'TEST' });
    const onRegistered = vi.fn();
    render(<CounterJoinFace onRegistered={onRegistered} />);
    await flush();
    fireEvent.click(screen.getByTestId('counter-join-test-code'));
    const calls = api.enter.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(api.enter.mock.calls.length).toBe(calls);
    await typeCode('305718');
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(onRegistered).toHaveBeenCalledWith('cred-t', '1 台目', 'TEST');
  });
});

describe('🔴 コードの在り処を平板に書く・日本語＋中文を固定で並べる（大王 2026-10-20 問答卡・D 窓 草稿 v2 ⑦⑧）', () => {
  const where = () => screen.getByTestId('counter-join-where').textContent ?? '';

  it('⑦ 未登録: 「コードは PC で出します」1. 開単頁の黄色い帯 2. 今日の受付の釦（PC の原字）。各文の下に中文', async () => {
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    await flush();
    expect(where()).toContain('コードは PC で出します');
    expect(where()).toContain('開単頁のいちばん上の黄色い帯（営業中で端末がないとき）');
    expect(where()).toContain('メニュー「今日の受付」→「＋ 端末を登録する（6 桁コードを出す）」（管理者）／「今日だけのコードを出す」');
    expect(where()).toContain('码在电脑上出');
    expect(where()).toContain('开单页最上面的黄条');
    expect(where(), '中文でも釦の名前は PC の日本語のまま').toContain('菜单「今日の受付」→「＋ 端末を登録する（6 桁コードを出す）」');
    const zh = screen.getAllByTestId('counter-join-zh').map((e) => e.textContent);
    expect(zh).toEqual(expect.arrayContaining(['这台平板没有登记', '输入 6 位码']));
    expect(screen.queryByText(/登録済み端末」でコードを出します/), '古い一文は消えた').toBeNull();
  });

  it('⑧ 6 桁の頁: 題の下に中文・同じ在り処の枠。鍵盤はそのまま', async () => {
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    await flush();
    fireEvent.click(screen.getByTestId('counter-join-open-pad'));
    expect(screen.getByText('6 桁コードを入れてください')).toBeTruthy();
    expect(screen.getByText('请输入 6 位码')).toBeTruthy();
    expect(where()).toContain('開単頁のいちばん上の黄色い帯');
    expect(screen.queryByText(/店員に「6 桁コード」を出してもらい/), '古い一文は消えた').toBeNull();
    expect(screen.getAllByRole('button').filter((b) => b.dataset.testid?.startsWith('counter-join-key-'))).toHaveLength(12);
  });

  it('🔴 画面の言語が English でも日本語＋中文（言語の切り替えに依らない）', async () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<CounterJoinFace onRegistered={vi.fn()} />);
    await flush();
    expect(screen.getByText('この端末は登録されていません')).toBeTruthy();
    expect(screen.getByText('这台平板没有登记')).toBeTruthy();
    expect(where()).toContain('コードは PC で出します');
    expect(where()).not.toContain('The code is shown on the PC');
  });
});

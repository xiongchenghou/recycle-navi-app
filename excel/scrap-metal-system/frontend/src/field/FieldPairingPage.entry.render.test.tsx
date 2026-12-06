// @vitest-environment jsdom
//
// 固定端末の入場の画面（大王 2026-10-19 草稿 v2）を偽の入場ポートで描く。
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldPairingPage from './FieldPairingPage';
import FieldDevice from './FieldDevice';
import { createFakeFieldPairing } from './fakeFieldPairing';
import { createFakeFieldPort } from './fakeFieldPort';
import { ENTRY_POLL_MS, REGISTERED_SHOW_MS } from './fieldPairing';
import { FIELD_PAIRING_COPY } from './fieldPairingCopy';
import type { FieldEntryOutcome, FieldEntryPort, FieldPairingPort } from './fieldPairingPort';
import type { FieldPortEvent } from './fieldPort';

afterEach(() => { cleanup(); vi.useRealTimers(); });

function fakeEntry(script: { key?: FieldEntryOutcome[]; code?: FieldEntryOutcome[]; enroll?: FieldEntryOutcome[] }, hasKey = true) {
  const calls: { via: string; args: unknown[] }[] = [];
  let key = hasKey;
  const next = (list: FieldEntryOutcome[] | undefined): FieldEntryOutcome => list?.shift() ?? { kind: 'retry' };
  const entry: FieldEntryPort = {
    hasKey: () => key,
    async enterWithKey() { calls.push({ via: 'key', args: [] }); const o = next(script.key); if (o.kind === 'notRegistered') key = false; return o; },
    async code(c) { calls.push({ via: 'code', args: [c] }); return next(script.code); },
    async enroll(c, choice, name) {
      calls.push({ via: 'enroll', args: [c, choice, name] });
      const o = next(script.enroll);
      if ((o.kind === 'joined' || o.kind === 'waiting') && o.registered) key = true;
      return o;
    },
  };
  const port: FieldPairingPort = { ...createFakeFieldPairing({ delayMs: 0 }), entry };
  return { port, calls };
}
const typeCode = (code: string) => { for (const c of code) fireEvent.click(screen.getByRole('button', { name: c })); };

describe('鍵のある端末', () => {
  it('🔴 開いた途端に鍵で入り、6 桁を打たずに開単へ', async () => {
    const { port, calls } = fakeEntry({ key: [{ kind: 'joined', registered: null }] });
    const onJoined = vi.fn();
    render(<FieldPairingPage port={port} onJoined={onJoined} initialLang="ja" />);
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([{ via: 'key', args: [] }]);
  });

  it('🔴 営業開始の前は「お待ちください」・10 秒ごとに鍵で聞き直し、網で落ちても待ちのまま', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    const { port, calls } = fakeEntry({ key: [
      { kind: 'waiting', name: '外場1', registered: null }, { kind: 'retry' }, { kind: 'joined', registered: null },
    ] });
    const onJoined = vi.fn();
    render(<FieldPairingPage port={port} onJoined={onJoined} initialLang="ja" />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('営業開始をお待ちください')).toBeTruthy();
    expect(screen.getByTestId('entry-waiting').textContent).toContain('外場1・登録済み');
    expect(screen.queryByTestId('pairing-keypad')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(ENTRY_POLL_MS); await Promise.resolve(); });
    expect(screen.getByText('営業開始をお待ちください')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(ENTRY_POLL_MS); await Promise.resolve(); });
    expect(onJoined).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.via)).toEqual(['key', 'key', 'key']);
  });

  it('🔴 作廃された鍵は「登録されていません」→ 6 桁の画面（A）へ', async () => {
    const { port } = fakeEntry({ key: [{ kind: 'notRegistered' }] });
    render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" />);
    expect(await screen.findByText('この端末は登録されていません')).toBeTruthy();
    expect(screen.getByText('営業中でも、登録されていない端末は使えません')).toBeTruthy();
    fireEvent.click(screen.getByTestId('entry-to-code'));
    expect(screen.getByText('この端末はまだ登録されていません')).toBeTruthy();
    expect(screen.getByTestId('pairing-keypad')).toBeTruthy();
  });

  it('自分で「外す」を押して戻ったら自動では入り直さない（「もう一度つなぐ」で鍵から）', async () => {
    const { port, calls } = fakeEntry({ key: [{ kind: 'joined', registered: null }] });
    render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" autoEnter={false} />);
    await act(async () => { await Promise.resolve(); });
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByTestId('entry-reconnect'));
    await waitFor(() => expect(calls).toHaveLength(1));
  });
});

describe('6 桁から登録', () => {
  it('🔴 B → C → D（登録しました）→ 開単。名前は初期値入り・空にすると押せない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port, calls } = fakeEntry({
      code: [{ kind: 'choose', codeKind: 'REGISTER' }],
      enroll: [{ kind: 'nameTaken' }, { kind: 'joined', registered: '外場 DT3' }],
    }, false);
    const onJoined = vi.fn();
    render(<FieldPairingPage port={port} onJoined={onJoined} initialLang="ja" />);
    expect(screen.getByText('この端末はまだ登録されていません')).toBeTruthy();
    typeCode('123456');
    await act(async () => { fireEvent.click(screen.getByTestId('pairing-connect')); await Promise.resolve(); });
    expect(screen.getByText('この端末をどう使いますか？')).toBeTruthy();
    expect(screen.getByText('登録すると、明日から「営業開始」だけで使えます')).toBeTruthy();
    fireEvent.click(screen.getByTestId('entry-choose-register'));
    const submit = screen.getByTestId('entry-name-submit') as HTMLButtonElement;
    expect(submit.textContent).toBe('この名前で登録する');
    // 初期値が入っていてそのまま押せる（大王 10-22 DT3: 薄い「例」だけの空欄で灰色の釦に詰まった）
    expect((screen.getByTestId('entry-name') as HTMLInputElement).value).toBe('外場 DT3');
    expect(submit.disabled).toBe(false);
    fireEvent.change(screen.getByTestId('entry-name'), { target: { value: '   ' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('entry-name'), { target: { value: '  外場   DT3 ' } });
    expect(submit.disabled).toBe(false);
    await act(async () => { fireEvent.click(submit); await Promise.resolve(); });
    expect(screen.getByText('この名前はもう使われています。別の名前にしてください。')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId('entry-name-submit')); await Promise.resolve(); });
    expect(screen.getByTestId('entry-registered').textContent).toContain('「外場 DT3」を登録しました');
    expect(onJoined).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(REGISTERED_SHOW_MS); });
    expect(onJoined).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      { via: 'code', args: ['123456'] },
      { via: 'enroll', args: ['123456', 'REGISTER', '外場 DT3'] },
      { via: 'enroll', args: ['123456', 'REGISTER', '外場 DT3'] },
    ]);
  });

  it('🔴 今日だけ: 営業開始の前は待ち、聞き直しは同じコード・同じ名前の「今日だけ」', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    const { port, calls } = fakeEntry({
      code: [{ kind: 'choose', codeKind: 'TODAY' }],
      enroll: [{ kind: 'waiting', name: null, registered: null }, { kind: 'joined', registered: null }],
    }, false);
    const onJoined = vi.fn();
    render(<FieldPairingPage port={port} onJoined={onJoined} initialLang="ja" />);
    typeCode('654321');
    await act(async () => { fireEvent.click(screen.getByTestId('pairing-connect')); await Promise.resolve(); });
    // 今日だけのコードは B を飛ばす
    expect(screen.getByText('この端末の名前（今日だけ）')).toBeTruthy();
    expect((screen.getByTestId('entry-name') as HTMLInputElement).value).toBe('臨時：外場');
    fireEvent.change(screen.getByTestId('entry-name'), { target: { value: '臨時：外場' } });
    await act(async () => { fireEvent.click(screen.getByTestId('entry-name-submit')); await Promise.resolve(); });
    expect(screen.getByTestId('entry-waiting').textContent).toContain('臨時：外場・今日だけ');
    await act(async () => { vi.advanceTimersByTime(ENTRY_POLL_MS); await Promise.resolve(); });
    expect(onJoined).toHaveBeenCalledTimes(1);
    expect(calls.slice(1)).toEqual([
      { via: 'enroll', args: ['654321', 'TODAY', '臨時：外場'] },
      { via: 'enroll', args: ['654321', 'TODAY', '臨時：外場'] },
    ]);
  });

  it('入場の画面では物の鍵盤の数字が 6 桁に入らない（名前を打てる）', async () => {
    const { port } = fakeEntry({ code: [{ kind: 'choose', codeKind: 'REGISTER' }] }, false);
    render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" />);
    typeCode('123456');
    await act(async () => { fireEvent.click(screen.getByTestId('pairing-connect')); await Promise.resolve(); });
    fireEvent.click(screen.getByTestId('entry-choose-register'));
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByText('この端末の名前')).toBeTruthy();
  });
});

describe('FieldDevice', () => {
  it('🔴 班が終わって戻ったら鍵で入り直す・自分で外したら入り直さない', async () => {
    const field = createFakeFieldPort('input');
    let emit: (e: FieldPortEvent) => void = () => undefined;
    const sub = field.subscribe.bind(field);
    field.subscribe = (l, o) => { emit = l; return sub(l, o); };
    const { port, calls } = fakeEntry({ key: [{ kind: 'waiting', name: '外場1', registered: null }] });
    const { unmount } = render(<FieldDevice pairing={port} port={field} initiallyJoined initialLang="ja" page={{ initialLang: 'ja' }} />);
    await screen.findAllByTestId('field-tab');
    act(() => emit({ kind: 'ended' }));
    expect(await screen.findByText('営業開始をお待ちください')).toBeTruthy();
    expect(calls).toHaveLength(1);
    unmount();

    const again = fakeEntry({ key: [{ kind: 'joined', registered: null }] });
    render(<FieldDevice pairing={again.port} port={createFakeFieldPort('input')} initiallyJoined initialLang="ja" page={{ initialLang: 'ja', initialMenu: 'leave' }} />);
    fireEvent.click(screen.getByTestId('field-leave-yes'));
    expect(await screen.findByTestId('entry-reconnect')).toBeTruthy();
    expect(again.calls).toHaveLength(0);
  });
});

describe('変異検査で見つかった抜け（11-18）', () => {
  it('鍵の入場が投げたら「もう一度」（結果不明にしない）・6 桁の送りが投げたら結果不明で数字を残す', async () => {
    const { port } = fakeEntry({});
    port.entry!.enterWithKey = () => Promise.reject(new Error('net'));
    render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" />);
    await waitFor(() => expect(screen.getByTestId('entry-entering').textContent).toBe(FIELD_PAIRING_COPY.ja.entry.enteringRetry));
    cleanup();
    const b = fakeEntry({}, false);
    b.port.entry!.code = () => Promise.reject(new Error('net'));
    render(<FieldPairingPage port={b.port} onJoined={() => undefined} initialLang="ja" />);
    typeCode('123456');
    await act(async () => { fireEvent.click(screen.getByTestId('pairing-connect')); await Promise.resolve(); });
    expect(await screen.findByText('コードは送りましたが、つながったかまだ分かりません。')).toBeTruthy();
    expect(screen.getByTestId('pairing-cells').textContent).toBe('123456');
  });
  it('名前が断られても打った名前は残る（初期値へ戻さない）・打ち直せば注意は消える', async () => {
    const { port } = fakeEntry({ code: [{ kind: 'choose', codeKind: 'REGISTER' }], enroll: [{ kind: 'nameTaken' }] }, false);
    render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" />);
    typeCode('123456');
    await act(async () => { fireEvent.click(screen.getByTestId('pairing-connect')); await Promise.resolve(); });
    fireEvent.click(screen.getByTestId('entry-choose-register'));
    fireEvent.change(screen.getByTestId('entry-name'), { target: { value: '北の外場' } });
    await act(async () => { fireEvent.click(screen.getByTestId('entry-name-submit')); await Promise.resolve(); });
    expect(screen.getByText('この名前はもう使われています。別の名前にしてください。')).toBeTruthy();
    expect((screen.getByTestId('entry-name') as HTMLInputElement).value).toBe('北の外場');
    fireEvent.change(screen.getByTestId('entry-name'), { target: { value: '北の外場2' } });
    expect(screen.queryByText('この名前はもう使われています。別の名前にしてください。')).toBeNull();
  });
  it('「登録しました」は決めた時間だけ見せ、待ちなら待ちの画面へ（開単へ飛ばさない）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port } = fakeEntry({
      code: [{ kind: 'choose', codeKind: 'REGISTER' }],
      enroll: [{ kind: 'waiting', name: '外場 DT3', registered: '外場 DT3' }],
    }, false);
    const onJoined = vi.fn();
    render(<FieldPairingPage port={port} onJoined={onJoined} initialLang="ja" />);
    typeCode('123456');
    await act(async () => { fireEvent.click(screen.getByTestId('pairing-connect')); await Promise.resolve(); });
    fireEvent.click(screen.getByTestId('entry-choose-register'));
    await act(async () => { fireEvent.click(screen.getByTestId('entry-name-submit')); await Promise.resolve(); });
    expect(screen.getByTestId('entry-registered')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(REGISTERED_SHOW_MS - 1); });
    expect(screen.getByTestId('entry-registered')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByTestId('entry-waiting').textContent).toContain('外場 DT3');
    expect(onJoined).not.toHaveBeenCalled();
  });
  it('断網の間は名前を送れない', () => {
    const { port } = fakeEntry({}, false);
    const off: FieldPairingPort = { ...port, onOnline: (l) => { l(false); return () => undefined; } };
    render(<FieldPairingPage port={off} onJoined={() => undefined} initialLang="ja" initialView={{ kind: 'name', code: '123456', choice: 'REGISTER', notice: null }} />);
    fireEvent.change(screen.getByTestId('entry-name'), { target: { value: '外場 DT3' } });
    expect((screen.getByTestId('entry-name-submit') as HTMLButtonElement).disabled).toBe(true);
  });
  it('「登録されていません」から 6 桁へ戻ると格子は空', () => {
    const { port } = fakeEntry({}, false);
    render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" initialView={{ kind: 'unregistered' }} initialCode="123456" />);
    fireEvent.click(screen.getByTestId('entry-to-code'));
    expect(screen.getByTestId('pairing-cells').textContent).toBe('');
  });
});

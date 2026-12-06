// @vitest-environment jsdom
//
// 接続コード画面と「⋯」→ この端末を外す の描画テスト（偽ポート）。
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPairingPage from './FieldPairingPage';
import FieldDevice from './FieldDevice';
import FieldPage from './FieldPage';
import { createFakeFieldPairing } from './fakeFieldPairing';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldPortEvent } from './fieldPort';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const typeCode = (code: string) => { for (const c of code) fireEvent.click(screen.getByRole('button', { name: c })); };
// 重量の欄は画面の鍵盤で打つ（系統の鍵盤は出さない・大王 10-21 主画面 (1)）
const padType = (input: HTMLInputElement, keys: string) => {
  fireEvent.click(input);
  const pad = within(screen.getByTestId('field-weight-pad'));
  for (const k of keys) fireEvent.click(pad.getByLabelText(`key ${k}`));
};
const padDone = () => fireEvent.click(screen.getByTestId('field-weight-done'));
const connectBtn = () => screen.getByTestId('pairing-connect') as HTMLButtonElement;

describe('接続コード', () => {
  it('6 桁そろうまで「接続」は押せない・正しいコードで開単画面へ', async () => {
    const onJoined = vi.fn();
    render(<FieldPairingPage port={createFakeFieldPairing({ delayMs: 0 })} onJoined={onJoined} initialLang="ja" />);
    typeCode('12345');
    expect(connectBtn().disabled).toBe(true);
    typeCode('6');
    expect(connectBtn().disabled).toBe(false);
    fireEvent.click(connectBtn());
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
  });

  it('🔴 最高指示 111: 格子の下の状態帯は常に 1 本・高さ 46px 固定で、中身だけ替わる（D 草稿 ⑧）', async () => {
    render(<FieldPairingPage port={createFakeFieldPairing({ delayMs: 0 })} onJoined={() => undefined} initialLang="ja" />);
    const bar = () => document.querySelector('[data-pairing-status]') as HTMLElement;
    expect(bar().getAttribute('data-testid')).toBe('pairing-hint');
    expect(bar().textContent).toBe('6 桁のコードを入れてください');
    expect(bar().style.height).toBe('46px');
    typeCode('482617');
    fireEvent.click(connectBtn());
    expect(await screen.findByText('コードが違います。')).toBeTruthy();
    expect(document.querySelectorAll('[data-pairing-status]')).toHaveLength(1);
    expect(bar().getAttribute('data-testid')).toBe('pairing-banner');
    expect(bar().className).toContain('err');
    expect(bar().style.height).toBe('46px');
    expect(bar().getAttribute('title')).toContain('数字を確かめて');
  });

  it('違うコードは赤い帯・格子を空にしてすぐ打ち直せる', async () => {
    render(<FieldPairingPage port={createFakeFieldPairing({ delayMs: 0 })} onJoined={() => undefined} initialLang="ja" />);
    typeCode('482617');
    fireEvent.click(connectBtn());
    expect(await screen.findByText('コードが違います。')).toBeTruthy();
    expect(screen.getByTestId('pairing-cells').textContent).toBe('');
    typeCode('1');
    expect(screen.getByTestId('pairing-cells').textContent).toBe('1');
    expect(screen.queryByText('コードが違います。')).toBeNull();
  });

  it('待ちは後端の秒数で数え、鍵盤は灰色・0 で戻る', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const t0 = Date.now();
    render(<FieldPairingPage port={createFakeFieldPairing()} onJoined={() => undefined} initialLang="ja" initialView={{ kind: 'locked', retryAtMs: t0 + 292_000 }} />);
    expect(screen.getByTestId('pairing-countdown').textContent).toBe('あと 4:52 で入れられます');
    expect((screen.getByRole('button', { name: '1' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(292_500); });
    expect(screen.queryByTestId('pairing-countdown')).toBeNull();
    expect((screen.getByRole('button', { name: '1' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('秒数が来なければ時間を作らず「しばらく」・鍵盤は止めない', () => {
    render(<FieldPairingPage port={createFakeFieldPairing()} onJoined={() => undefined} initialLang="ja" initialView={{ kind: 'locked', retryAtMs: null }} />);
    expect(screen.getByTestId('pairing-countdown').textContent).toBe('しばらく待ってから、もう一度入れてください。');
    expect(screen.getByTestId('pairing-countdown').textContent).not.toMatch(/\d:\d\d/);
    expect((screen.getByRole('button', { name: '1' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('断網でも打てるが「接続」は灰色', () => {
    render(<FieldPairingPage port={createFakeFieldPairing({ online: false })} onJoined={() => undefined} initialLang="ja" />);
    typeCode('123456');
    expect(screen.getByTestId('pairing-cells').textContent).toBe('123456');
    expect(connectBtn().disabled).toBe(true);
    expect(screen.getByText('ネットにつながっていません。')).toBeTruthy();
  });

  it('結果不明は自動で送り直さない・「やめて」は確かめてから', async () => {
    const pairing = createFakeFieldPairing({ delayMs: 0 });
    const join = vi.spyOn(pairing, 'join');
    render(<FieldPairingPage port={pairing} onJoined={() => undefined} initialLang="ja" />);
    typeCode('999999');
    fireEvent.click(connectBtn());
    expect(await screen.findByText('コードは送りましたが、つながったかまだ分かりません。')).toBeTruthy();
    expect(screen.getByTestId('pairing-cells').textContent).toBe('999999');
    expect(connectBtn().disabled).toBe(true);
    fireEvent.click(screen.getByText('やめて新しいコードで'));
    expect(document.activeElement?.textContent).toBe('戻る');
    fireEvent.click(screen.getByText('接続をやめる'));
    await waitFor(() => expect(screen.getByTestId('pairing-cells').textContent).toBe(''));
    expect(join).toHaveBeenCalledTimes(1);
  });
  it('「結果を確認」は確かめる口だけを呼び、同じコードを送り直さない', async () => {
    const pairing = createFakeFieldPairing({ delayMs: 0 });
    const join = vi.spyOn(pairing, 'join');
    const check = vi.spyOn(pairing, 'checkResult');
    const onJoined = vi.fn();
    render(<FieldPairingPage port={pairing} onJoined={onJoined} initialLang="ja" />);
    typeCode('999999');
    fireEvent.click(connectBtn());
    await screen.findByText('コードは送りましたが、つながったかまだ分かりません。');
    fireEvent.click(screen.getByText('結果を確認'));
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(check).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('join が投げたら「違う」ではなく結果不明（数字を残し、打ち直させない）', async () => {
    const pairing = createFakeFieldPairing({ delayMs: 0 });
    pairing.join = () => Promise.reject(new Error('lost'));
    render(<FieldPairingPage port={pairing} onJoined={() => undefined} initialLang="ja" />);
    typeCode('482617');
    fireEvent.click(connectBtn());
    expect(await screen.findByText('コードは送りましたが、つながったかまだ分かりません。')).toBeTruthy();
    expect(screen.queryByText('コードが違います。')).toBeNull();
    expect(screen.getByTestId('pairing-cells').textContent).toBe('482617');
    expect(connectBtn().disabled).toBe(true);
  });
});

describe('「⋯」→ この端末を外す', () => {
  it('まだ送っていない車番を出し、既定は「戻る」', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" onLeave={async () => undefined} />);
    await screen.findAllByTestId('field-tab');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-leave'));
    const dlg = screen.getByTestId('field-leave-dialog');
    expect(dlg.textContent).toContain('まだ内場へ送っていない車番があります：');
    expect(dlg.textContent).toContain('1234');
    expect(dlg.textContent).not.toContain('56'); // 送信済みは数えない
    expect(document.activeElement?.textContent).toBe('戻る');
  });

  it('送信済みの台を手元で直しかけていれば、その車番も出す', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" onLeave={async () => undefined} />);
    const tabs = await screen.findAllByTestId('field-tab');
    fireEvent.click(tabs.find((x) => x.textContent?.includes('56'))!);
    const gross = screen.getAllByTestId('field-row')[0].querySelector('input')!;
    padType(gross, '230');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-leave'));
    expect(screen.getByTestId('field-leave-dialog').textContent).toContain('56');
  });

  it('保存が返るまで「外す」は押せない', async () => {
    const port = createFakeFieldPort('input');
    let release: () => void = () => undefined;
    const save = port.saveRow.bind(port);
    port.saveRow = (t, row) => new Promise((ok) => { release = () => ok(save(t, row)); });
    const onLeave = vi.fn(async () => undefined);
    render(<FieldPage port={port} initialLang="ja" onLeave={onLeave} />);
    const tabs = await screen.findAllByTestId('field-tab');
    fireEvent.click(tabs.find((x) => x.textContent?.includes('56'))!);
    const gross = screen.getAllByTestId('field-row')[0].querySelector('input')!;
    padType(gross, '230');
    padDone();
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-leave'));
    const yes = screen.getByTestId('field-leave-yes') as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    expect(screen.getByTestId('field-leave-wait')).toBeTruthy();
    fireEvent.click(yes);
    expect(onLeave).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await waitFor(() => expect((screen.getByTestId('field-leave-yes') as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByTestId('field-leave-wait')).toBeNull();
  });

  it('保存が 2 本走っていれば、両方返るまで「外す」は押せない', async () => {
    const port = createFakeFieldPort('input');
    const releases: Array<() => Promise<void>> = [];
    const save = port.saveRow.bind(port);
    port.saveRow = (t, row) => new Promise((ok) => { releases.push(async () => { ok(await save(t, row)); }); });
    // 1 本目の返りが画面まで届き切るのを待つ（届く前に見ても「押せない」のは当たり前）
    const settle = async (i: number) => act(async () => { await releases[i](); await new Promise((r) => setTimeout(r, 20)); });
    render(<FieldPage port={port} initialLang="ja" onLeave={async () => undefined} />);
    const tabs = await screen.findAllByTestId('field-tab');
    // 別々の台で 1 本ずつ（同時に 2 本の保存が返りを待つ）
    for (const [tab, v] of [[tabs.findIndex((x) => x.textContent?.includes('56')), '230'], [tabs.findIndex((x) => !x.textContent?.includes('56')), '125']] as const) {
      // 値を変えないと保存しない（#983 Codex P1 の後：変えた欄だけ送る）
      fireEvent.click(screen.getAllByTestId('field-tab')[tab]);
      const gross = screen.getAllByTestId('field-row')[0].querySelector('input')!;
      padType(gross, v);
      padDone();
    }
    expect(releases).toHaveLength(2);
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-leave'));
    const yes = () => screen.getByTestId('field-leave-yes') as HTMLButtonElement;
    expect(yes().disabled).toBe(true);
    await settle(0);
    expect(yes().disabled).toBe(true);
    expect(screen.getByTestId('field-leave-wait')).toBeTruthy();
    await settle(1);
    await waitFor(() => expect(yes().disabled).toBe(false));
  });

  it('外せたか分からなければ画面に留まって言う', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialMenu="leave" onLeave={() => Promise.reject(new Error('x'))} />);
    fireEvent.click(screen.getByTestId('field-leave-yes'));
    expect(await screen.findByText('外せたか、まだ確認できていません。もう一度「外す」を押してください。')).toBeTruthy();
  });

  it('外すと接続コード画面へ・班次が閉じたら青い帯つきで戻る', async () => {
    const port = createFakeFieldPort('input');
    let emit: (e: FieldPortEvent) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { emit = l; return sub(l, o); };
    const pairing = createFakeFieldPairing({ delayMs: 0 });
    const { unmount } = render(<FieldDevice pairing={pairing} port={port} initiallyJoined initialLang="ja" page={{ initialLang: 'ja', initialMenu: 'leave' }} />);
    fireEvent.click(screen.getByTestId('field-leave-yes'));
    expect(await screen.findByTestId('field-pairing')).toBeTruthy();
    expect(screen.queryByTestId('pairing-banner')).toBeNull();
    unmount();

    render(<FieldDevice pairing={pairing} port={port} initiallyJoined initialLang="ja" page={{ initialLang: 'ja' }} />);
    await screen.findAllByTestId('field-tab');
    act(() => emit({ kind: 'ended' }));
    expect(await screen.findByText('班が終わったか、この端末が外されました。')).toBeTruthy();
  });
});

describe('変異検査で見つかった抜け（11-18）', () => {
  it('「結果を確認」でも分からなければ、送った数字を格子に残す', async () => {
    const pairing = createFakeFieldPairing({ delayMs: 0 });
    pairing.checkResult = () => Promise.resolve({ kind: 'unknown' });
    render(<FieldPairingPage port={pairing} onJoined={() => undefined} initialLang="ja" />);
    typeCode('999999');
    fireEvent.click(connectBtn());
    await screen.findByText('コードは送りましたが、つながったかまだ分かりません。');
    await act(async () => { fireEvent.click(screen.getByText('結果を確認')); await Promise.resolve(); });
    await screen.findByText('コードは送りましたが、つながったかまだ分かりません。');
    expect(screen.getByTestId('pairing-cells').textContent).toBe('999999');
  });
  it('秒数つきの待ちは物の鍵盤でも打てない・格子は錠の形（結果不明も）', () => {
    const t0 = Date.now();
    render(<FieldPairingPage port={createFakeFieldPairing()} onJoined={() => undefined} initialLang="ja" initialView={{ kind: 'locked', retryAtMs: t0 + 292_000 }} />);
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByTestId('pairing-cells').textContent).toBe('');
    expect(screen.getByTestId('pairing-cells').firstElementChild!.className).toContain('lock');
    cleanup();
    render(<FieldPairingPage port={createFakeFieldPairing()} onJoined={() => undefined} initialLang="ja" initialView={{ kind: 'unknown' }} initialCode="999999" />);
    expect(screen.getByTestId('pairing-cells').firstElementChild!.className).toContain('lock');
  });
  it('物の鍵盤の Enter で接続する・6 桁そろわなければ送らない', async () => {
    const pairing = createFakeFieldPairing({ delayMs: 0 });
    const join = vi.spyOn(pairing, 'join');
    const onJoined = vi.fn();
    render(<FieldPairingPage port={pairing} onJoined={onJoined} initialLang="ja" />);
    for (const k of '12345') fireEvent.keyDown(window, { key: k });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(join).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: '6' });
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(join).toHaveBeenCalledWith('123456');
  });
});

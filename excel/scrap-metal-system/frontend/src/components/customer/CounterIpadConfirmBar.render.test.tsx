// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CounterIpadConfirmBar from './CounterIpadConfirmBar';
import { useLayoutStore } from '../../stores/useLayoutStore';

const api = vi.hoisted(() => ({ view: vi.fn(), close: vi.fn(), sig: vi.fn(), reshow: vi.fn() }));
vi.mock('../../api/counter', () => ({
  getCounterDetailConfirmation: api.view, closeCounterIpad: api.close, getCounterDetailConfirmationSignature: api.sig,
  reshowCounterIpad: api.reshow,
}));

const session = { id: 's1', status: 'IN_PROGRESS', mode: 'SALE', details: { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 } } as never;
const showing = { kind: 'SALE', confirmedAt: '2026-10-06T10:12:00', hasSignature: true, ipadShowing: true, stale: false };
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); api.view.mockReset().mockResolvedValue(showing); api.close.mockReset().mockResolvedValue(undefined); api.sig.mockReset().mockResolvedValue('data:image/png;base64,AAAA'); api.reshow.mockReset().mockResolvedValue(undefined); });
afterEach(cleanup);
const mount = (s = session, onClosed = vi.fn()) => ({ onClosed, ...render(<CounterIpadConfirmBar sessionId="s1" session={s} onClosed={onClosed} />) });

describe('PC: お客様確認と「iPad を閉じる」', () => {
  it('明細を送っていなければ何も出さない（印刷の邪魔をしない）', async () => {
    const { container } = mount({ id: 's1', status: 'IN_PROGRESS', details: {} } as never);
    expect(container.textContent).toBe('');
    expect(api.view).not.toHaveBeenCalled();
  });
  it('確認済み・iPad 表示中: 「お客様確認：済 10:12」「iPad 表示中」「署名を見る」「iPad を閉じる」', async () => {
    mount();
    await screen.findByTestId('counter-confirm-done');
    expect(screen.getByTestId('counter-confirm-done').textContent).toBe('お客様確認：済 10:12');
    expect(screen.getByTestId('counter-confirm-showing').textContent).toBe('iPad 表示中');
    expect(screen.getByTestId('counter-confirm-close').textContent).toBe('iPad を閉じる');
  });
  it('未確認は「お客様確認：未」だけ。閉じる釦は出ない・赤くしない', async () => {
    api.view.mockResolvedValue(null);
    mount({ id: 's1', status: 'IN_PROGRESS', details: { rev: 'r1', total: 100 } } as never);
    await screen.findByTestId('counter-confirm-pending');
    expect(screen.getByTestId('counter-confirm-pending').textContent).toBe('お客様確認：未');
    expect(screen.queryByTestId('counter-confirm-close')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('閉じるは 2 段: 押しただけでは閉じない。「やめる」で戻れる。「閉じる」で 1 回だけ送る', async () => {
    const { onClosed } = mount();
    fireEvent.click(await screen.findByTestId('counter-confirm-close'));
    expect(screen.getByTestId('counter-confirm-close-ask').textContent).toContain('iPad を閉じますか？');
    expect(api.close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-confirm-close-no'));
    expect(screen.queryByTestId('counter-confirm-close-ask')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-confirm-close'));
    api.view.mockResolvedValue({ ...showing, ipadShowing: false, closedAt: '2026-10-06T10:30:00', closedReason: 'PC_CLOSED' });
    const yes = screen.getByTestId('counter-confirm-close-yes');
    fireEvent.click(yes); fireEvent.click(yes);
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(api.close).toHaveBeenCalledTimes(1);
    expect(api.close).toHaveBeenCalledWith('s1');
    await screen.findByTestId('counter-confirm-closed');
    expect(screen.queryByTestId('counter-confirm-close')).toBeNull();
  });
  it('閉じられなかったら理由を言い、釦は残る（もう一度押せる）', async () => {
    api.close.mockRejectedValue(new Error('x'));
    mount();
    fireEvent.click(await screen.findByTestId('counter-confirm-close'));
    fireEvent.click(screen.getByTestId('counter-confirm-close-yes'));
    await screen.findByTestId('counter-confirm-close-failed');
    expect(screen.getByTestId('counter-confirm-close-yes')).toBeTruthy();
  });
  it('署名を見る（販売）: 押したときだけ画像を取りに行く', async () => {
    mount();
    fireEvent.click(await screen.findByTestId('counter-confirm-signature-toggle'));
    await screen.findByTestId('counter-confirm-signature');
    expect(api.sig).toHaveBeenCalledTimes(1);
  });
  it('3 秒ごとに状態を読み直す（別の PC で閉じても追いつく）', async () => {
    vi.useFakeTimers();
    try {
      mount();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      const first = api.view.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(api.view.mock.calls.length).toBeGreaterThan(first);
    } finally { vi.useRealTimers(); }
  });
  it('🔴 客が確認し直して署名し直したら、新しい署名を取りに行く（鍵は受付＋確認時刻・A 査読 #594 P1）', async () => {
    /* 時計は偽物にする: 3 秒おきの読み直しを本物の時間で待つと、CI の負荷で waitFor の上限
       （4 秒）や試験の上限に当たって赤くなった（#604・#612 で連続）。進める時間は決まっている */
    vi.useFakeTimers();
    try {
      api.sig.mockResolvedValueOnce('data:image/png;base64,OLD').mockResolvedValueOnce('data:image/png;base64,NEW');
      const { rerender } = render(<CounterIpadConfirmBar sessionId="s1" session={session} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      fireEvent.click(screen.getByTestId('counter-confirm-signature-toggle'));
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.getByTestId('counter-confirm-signature').getAttribute('src')).toBe('data:image/png;base64,OLD');
      // PC が直して客が確認し直した → 確認時刻が進む（3 秒おきの読み直しで追いつく）
      api.view.mockResolvedValue({ ...showing, confirmedAt: '2026-10-06T10:40:00' });
      rerender(<CounterIpadConfirmBar sessionId="s1" session={session} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(screen.getByTestId('counter-confirm-done').textContent).toBe('お客様確認：済 10:40');
      // 旧い画像は出さない。窓は「閉じた」扱いに戻り（釦は「署名を見る」）、開き直すと新しい画像を取る
      expect(screen.queryByTestId('counter-confirm-signature')).toBeNull();
      expect(screen.getByTestId('counter-confirm-signature-toggle').textContent).toBe('署名を見る');
      fireEvent.click(screen.getByTestId('counter-confirm-signature-toggle'));
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.getByTestId('counter-confirm-signature').getAttribute('src')).toBe('data:image/png;base64,NEW');
      expect(api.sig).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('🔴 画像が在途のうちに受付が替わったら、遅着した前の客の署名を次の客の帯に出さない（A 査読 #594 P1）', async () => {
    let finish!: (src: string) => void;
    api.sig.mockImplementationOnce(() => new Promise<string>(r => { finish = r; }));
    const s2 = { id: 's2', status: 'IN_PROGRESS', mode: 'SALE', details: { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 } } as never;
    const { rerender } = render(<CounterIpadConfirmBar sessionId="s1" session={session} />);
    fireEvent.click(await screen.findByTestId('counter-confirm-signature-toggle'));
    rerender(<CounterIpadConfirmBar sessionId="s2" session={s2} />);
    await screen.findByTestId('counter-confirm-close');
    await act(async () => { finish('data:image/png;base64,S1'); });
    api.sig.mockResolvedValueOnce('data:image/png;base64,S2');
    fireEvent.click(screen.getByTestId('counter-confirm-signature-toggle'));
    await waitFor(() => expect(screen.getByTestId('counter-confirm-signature').getAttribute('src')).toBe('data:image/png;base64,S2'));
    expect(api.sig).toHaveBeenLastCalledWith('s2');
  });
  it('🔴 状態の応答も同じ: s1 の応答が s2 へ替わった後に落ちても s2 の帯を汚さない', async () => {
    let finish!: (v: unknown) => void;
    api.view.mockReset().mockImplementationOnce(() => new Promise(r => { finish = r; })).mockResolvedValue(null);
    const s2 = { id: 's2', status: 'IN_PROGRESS', mode: 'SALE', details: { rev: 'r9', total: 5 } } as never;
    const { rerender } = render(<CounterIpadConfirmBar sessionId="s1" session={session} />);
    rerender(<CounterIpadConfirmBar sessionId="s2" session={s2} />);
    await screen.findByTestId('counter-confirm-pending');
    await act(async () => { finish(showing); });
    expect(screen.queryByTestId('counter-confirm-done')).toBeNull();
    expect(screen.getByTestId('counter-confirm-pending')).toBeTruthy();
  });
});

describe('客名の行の小札（大王 2026-10-14・RULINGS 92 ③）', () => {
  const host = () => { const el = document.createElement('div'); el.dataset.testid = 'host'; document.body.appendChild(el); return el; };
  afterEach(() => { document.body.innerHTML = ''; });
  it('確認・署名済み: 客名の行に「署名済 10:12」と署名の縮小図が自動で出る（押さなくても）・押すと拡大', async () => {
    const h = host();
    render(<CounterIpadConfirmBar sessionId="s1" session={session} chipHost={h} />);
    await waitFor(() => expect(h.querySelector('[data-testid="counter-confirm-chip-signature"] img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA'));
    expect(h.querySelector('[data-testid="counter-confirm-chip-text"]')?.textContent).toBe('✓ お客様確認・署名済 10:12');
    // 「OCR 表示中」は文字でなく点（幅を取らない）。意味は aria-label と title に
    expect(h.querySelector('[data-testid="counter-confirm-chip-showing"]')?.getAttribute('aria-label')).toBe('OCR 表示中');
    expect(h.querySelector('[data-testid="counter-confirm-chip-showing"]')?.textContent).toBe('');
    expect(api.sig).toHaveBeenCalledTimes(1);
    fireEvent.click(h.querySelector('[data-testid="counter-confirm-chip-signature"]')!);
    expect(h.querySelector('[data-testid="counter-confirm-chip-zoom"]')).toBeTruthy();
    // 「更多」の中の閉じる釦は今までどおり帯に残る
    expect(screen.getByTestId('counter-confirm-close')).toBeTruthy();
  });
  it('印刷して閉じた後も緑の小札と署名は消えない（「表示中」だけ消える）', async () => {
    api.view.mockResolvedValue({ ...showing, ipadShowing: false, closedAt: '2026-10-06T10:30:00', closedReason: 'PRINTED' });
    const h = host();
    render(<CounterIpadConfirmBar sessionId="s1" session={{ ...(session as object), status: 'COMPLETED' } as never} chipHost={h} />);
    await waitFor(() => expect(h.querySelector('[data-testid="counter-confirm-chip-signature"]')).toBeTruthy());
    expect(h.querySelector('[data-testid="counter-confirm-chip"]')?.getAttribute('data-tone')).toBe('done');
    expect(h.querySelector('[data-testid="counter-confirm-chip-showing"]')).toBeNull();
  });
  it('未確認は橙の「未確認」だけ・署名は取りに行かない', async () => {
    api.view.mockResolvedValue(null);
    const h = host();
    render(<CounterIpadConfirmBar sessionId="s1" session={{ id: 's1', status: 'IN_PROGRESS', mode: 'SALE', details: { rev: 'r1', total: 100 } } as never} chipHost={h} />);
    await waitFor(() => expect(h.querySelector('[data-testid="counter-confirm-chip-text"]')?.textContent).toBe('— お客様未確認'));
    expect(api.sig).not.toHaveBeenCalled();
  });
  it('買取の受付には小札を出さない（署名は明細より前・受付条に既に在る）', async () => {
    const h = host();
    render(<CounterIpadConfirmBar sessionId="s1" session={{ ...(session as object), mode: 'PURCHASE' } as never} chipHost={h} />);
    await screen.findByTestId('counter-confirm-done');
    expect(h.querySelector('[data-testid="counter-confirm-chip"]')).toBeNull();
  });
});

describe('iPad の枠（印刷後 30 秒で閉じる・「再表示」・裁定 253〔仮番〕）', () => {
  const host = () => { const el = document.createElement('div'); document.body.appendChild(el); return el; };
  const closed = { ...showing, ipadShowing: false, closedAt: '2026-10-06T10:30:00', closedReason: 'AUTO_CLOSE' };
  const slot = (h: HTMLElement) => h.querySelector('[data-testid="counter-ipad-slot"]');
  const mountChip = (s: unknown = session) => { const h = host(); render(<CounterIpadConfirmBar sessionId="s1" session={s as never} chipHost={h} />); return h; };

  it('印刷前の表示中は青い点だけ（秒読みは出さない）・枠の幅は固定 64px', async () => {
    const h = mountChip();
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('showing'));
    expect(h.querySelector('[data-testid="counter-confirm-chip-showing"]')).toBeTruthy();
    expect(h.querySelector('[data-testid="counter-ipad-slot-clock"]')).toBeNull();
    expect(slot(h)?.className).toContain('w-16');
  });
  it('印刷を出した後は同じ枠に残り秒「0:24」', async () => {
    api.view.mockResolvedValue({ ...showing, autoCloseInMs: 23_500 });
    const h = mountChip();
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('countdown'));
    expect(h.querySelector('[data-testid="counter-ipad-slot-clock"]')?.textContent).toBe('0:24');
    expect(slot(h)?.className).toContain('w-16');
  });
  it('閉じた後は「再表示」: 押すと 1 回だけ送り、状態を読み直す', async () => {
    api.view.mockResolvedValue({ ...closed, reshowable: true });
    const h = mountChip();
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('reshow'));
    const calls = api.view.mock.calls.length;
    await act(async () => { fireEvent.click(h.querySelector('[data-testid="counter-ipad-slot-reshow"]')!); });
    expect(api.reshow).toHaveBeenCalledTimes(1);
    expect(api.reshow).toHaveBeenCalledWith('s1');
    expect(api.view.mock.calls.length).toBeGreaterThan(calls);
    expect(slot(h)?.className).toContain('w-16');
  });
  it('🔴 印刷済みの伝票は客の欄ごと pointer-events-none —— 枠は自分で戻さないと「再表示」がマウスで押せない（2026-12-10 実測）', async () => {
    api.view.mockResolvedValue({ ...closed, reshowable: true });
    const h = mountChip();
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('reshow'));
    expect(slot(h)?.className.split(' ')).toContain('pointer-events-auto');
  });
  it('次のお客様の接客中は「接客中」: 押しても送らず、浮いた一行で理由を言う', async () => {
    api.view.mockResolvedValue({ ...closed, reshowable: true, ipadBusy: true });
    const h = mountChip();
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('busy'));
    await act(async () => { fireEvent.click(h.querySelector('[data-testid="counter-ipad-slot-busy"]')!); });
    expect(api.reshow).not.toHaveBeenCalled();
    expect(h.querySelector('[data-testid="counter-ipad-slot-busy-hint"]')).toBeTruthy();
  });
  it('再表示できなかったら浮いた一行で言い、釦は残る', async () => {
    api.view.mockResolvedValue({ ...closed, reshowable: true });
    api.reshow.mockRejectedValue(new Error('x'));
    const h = mountChip();
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('reshow'));
    await act(async () => { fireEvent.click(h.querySelector('[data-testid="counter-ipad-slot-reshow"]')!); });
    await waitFor(() => expect(h.querySelector('[data-testid="counter-ipad-slot-failed"]')).toBeTruthy());
    expect(h.querySelector('[data-testid="counter-ipad-slot-reshow"]')).toBeTruthy();
  });
  it('明細が確認の後に変わった・印刷前に閉じた受付には「再表示」を出さない', async () => {
    api.view.mockResolvedValue({ ...closed, reshowable: false });
    const h = mountChip();
    await waitFor(() => expect(h.querySelector('[data-testid="counter-confirm-chip"]')).toBeTruthy());
    // 枠は場所を取ったまま空（出入りで隣を動かさない・裁定 111）
    expect(slot(h)?.getAttribute('data-state')).toBe('none');
    expect(h.querySelector('[data-testid="counter-ipad-slot-reshow"]')).toBeNull();
    expect(screen.queryByTestId('counter-confirm-reshow')).toBeNull();
  });
  it('買取も同じ枠（小札は出さず、枠だけ）', async () => {
    api.view.mockResolvedValue({ ...closed, kind: 'PURCHASE', reshowable: true });
    const h = mountChip({ ...(session as object), mode: 'PURCHASE' });
    await waitFor(() => expect(slot(h)?.getAttribute('data-state')).toBe('reshow'));
    expect(h.querySelector('[data-testid="counter-confirm-chip"]')).toBeNull();
    expect(h.querySelector('[data-testid="counter-ipad-slot-host"]')).toBeTruthy();
  });
  it('「その他」の帯にも入口: 閉じた後だけ「iPad にもう一度明細を見せる」', async () => {
    api.view.mockResolvedValue({ ...closed, reshowable: true });
    mount();
    const entry = await screen.findByTestId('counter-confirm-reshow');
    await act(async () => { fireEvent.click(entry); });
    expect(api.reshow).toHaveBeenCalledTimes(1);
  });
});

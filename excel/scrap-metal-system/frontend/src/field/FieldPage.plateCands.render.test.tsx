// @vitest-environment jsdom
//
// 車番候補（D 草稿 TgFsvkK2GsAzGiNu3hQWVG・大王 10-26 問答卡：日付なし／1 件でも出す／底は 2 釦）。
// 車番を決めたら、前に来た車の車両詳細を枡で出す。押せば入る。候補が無い・読めない時は今までどおり車両詳細へ。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldPlateCandidatesResult } from './fieldPort';

afterEach(cleanup);

async function decide(no: string, setup?: (port: ReturnType<typeof createFakeFieldPort>) => void) {
  const port = createFakeFieldPort('input');
  setup?.(port);
  const createWork = vi.spyOn(port, 'createWork');
  const amendPlate = vi.spyOn(port, 'amendPlate');
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findByDisplayValue('120.0');
  fireEvent.click(screen.getByLabelText('新しい車'));
  const np = within(screen.getByTestId('field-numpad'));
  for (const k of no) fireEvent.click(np.getByLabelText(k));
  fireEvent.click(np.getByText('決定'));
  return { port, createWork, amendPlate };
}

describe('車番候補', () => {
  it('候補があれば枡で出す（作る前）。押すとその車番で作り、車両詳細の 3 つを書いて明細へ', async () => {
    const { createWork, amendPlate } = await decide('10');
    const sheet = await screen.findByTestId('field-plate-cands');
    expect(within(sheet).getByText('車番 10 の車両詳細')).toBeTruthy();
    const tiles = within(sheet).getAllByTestId('field-plate-cand');
    expect(tiles).toHaveLength(6);
    expect(tiles[0].textContent).toContain('湘南');
    expect(tiles[0].textContent).toContain('・・-10');
    expect(within(sheet).getByTestId('field-plate-cand-none')).toBeTruthy();
    expect(createWork).not.toHaveBeenCalled();
    fireEvent.click(tiles[0]);
    await waitFor(() => expect(amendPlate).toHaveBeenCalledTimes(1));
    expect(createWork).toHaveBeenCalledWith('10');
    expect(amendPlate.mock.calls[0][1]).toEqual({ region: '湘南', plateClass: '483', kana: 'ぬ' });
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
  });

  it('欠けた段は空のまま入れる（地名だけの候補）', async () => {
    const { amendPlate } = await decide('10');
    fireEvent.click((await screen.findAllByTestId('field-plate-cand'))[4]);
    await waitFor(() => expect(amendPlate).toHaveBeenCalledTimes(1));
    expect(amendPlate.mock.calls[0][1]).toEqual({ region: '湘南', plateClass: '', kana: '' });
  });

  it('1 件でも出す（自動では入れない）・層の外を押しても閉じない', async () => {
    const { createWork } = await decide('88');
    const sheet = await screen.findByTestId('field-plate-cands');
    expect(within(sheet).getAllByTestId('field-plate-cand')).toHaveLength(1);
    fireEvent.click(sheet);
    expect(screen.getByTestId('field-plate-cands')).toBeTruthy();
    expect(createWork).not.toHaveBeenCalled();
  });

  it('「車番を直す」は数字を残して車番の鍵盤へ（まだ作らない）', async () => {
    const { createWork } = await decide('10');
    fireEvent.click(await screen.findByTestId('field-plate-cand-fix'));
    expect(screen.getByTestId('field-numpad-value').textContent).toBe('10');
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(createWork).not.toHaveBeenCalled();
  });

  it('「あとで（明細へ）」は作って明細へ（車両詳細は開かない・書かない）', async () => {
    const { createWork, amendPlate } = await decide('10');
    fireEvent.click(await screen.findByTestId('field-plate-cand-later'));
    await waitFor(() => expect(createWork).toHaveBeenCalledWith('10'));
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
    expect(amendPlate).not.toHaveBeenCalled();
  });

  it('「該当なし・自分で入力」は作って今の車両詳細を開く', async () => {
    const { createWork } = await decide('10');
    fireEvent.click(await screen.findByTestId('field-plate-cand-none'));
    expect(await screen.findByTestId('field-plate-sheet')).toBeTruthy();
    expect(createWork).toHaveBeenCalledWith('10');
  });

  it('候補 0 件は黙って今までどおり車両詳細へ', async () => {
    const { createWork } = await decide('44');
    expect(await screen.findByTestId('field-plate-sheet')).toBeTruthy();
    expect(createWork).toHaveBeenCalledWith('44');
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });

  it('候補を聞けない端末（ポートに無い）は今までどおり', async () => {
    const { createWork } = await decide('10', (port) => { delete (port as { plateCandidates?: unknown }).plateCandidates; });
    expect(await screen.findByTestId('field-plate-sheet')).toBeTruthy();
    expect(createWork).toHaveBeenCalledWith('10');
  });

  it('読めなければ一言だけ出して車両詳細へ・同じ車番の 2 回目は言わない', async () => {
    const ask = vi.fn(async (): Promise<FieldPlateCandidatesResult> => ({ ok: false }));
    const { createWork } = await decide('10', (port) => { port.plateCandidates = ask; });
    expect(await screen.findByTestId('field-plate-sheet')).toBeTruthy();
    expect(screen.getByTestId('field-toast').textContent).toContain('候補を読めませんでした');
    expect(createWork).toHaveBeenCalledWith('10');
    await waitFor(() => expect(screen.queryByTestId('field-toast')).toBeNull(), { timeout: 4000 });
    fireEvent.click(screen.getByTestId('field-plate-skip'));
    fireEvent.click(screen.getByLabelText('新しい車'));
    const np = within(screen.getByTestId('field-numpad'));
    for (const k of '10') fireEvent.click(np.getByLabelText(k));
    fireEvent.click(np.getByText('決定'));
    await waitFor(() => expect(createWork).toHaveBeenCalledTimes(2));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('field-toast')).toBeNull();
  }, 10000);

  it('「決定」を 2 回押しても車は 1 台だけ（前の問い合わせは捨てる・一言も出さない）', async () => {
    const ask = vi.fn((no: string, { signal }: { signal: AbortSignal }) => new Promise<FieldPlateCandidatesResult>((res) => {
      signal.addEventListener('abort', () => res({ aborted: true }));
      setTimeout(() => res({ ok: true, number: no, items: [] }), 100);
    }));
    const { createWork } = await decide('10', (port) => { port.plateCandidates = ask; });
    fireEvent.click(within(screen.getByTestId('field-numpad')).getByText('決定'));
    expect(await screen.findByTestId('field-plate-sheet')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 200));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(createWork).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });

  it('返事が来なければ 1.5 秒で諦めて車両詳細へ（一言つき）', async () => {
    const ask = vi.fn((_no: string, { signal }: { signal: AbortSignal }) => new Promise<FieldPlateCandidatesResult>((res) => {
      signal.addEventListener('abort', () => res({ aborted: true }));
    }));
    const { createWork } = await decide('10', (port) => { port.plateCandidates = ask; });
    expect(createWork).not.toHaveBeenCalled();
    expect(await screen.findByTestId('field-plate-sheet', {}, { timeout: 3000 })).toBeTruthy();
    expect(createWork).toHaveBeenCalledWith('10');
    expect(screen.getByTestId('field-toast').textContent).toContain('候補を読めませんでした');
  });

  it('0（ナンバーなし）は聞かずに今までどおり車両詳細へ', async () => {
    const ask = vi.fn();
    const { createWork } = await decide('0', (port) => { port.plateCandidates = ask; });
    expect(await screen.findByTestId('field-plate-sheet')).toBeTruthy();
    expect(createWork).toHaveBeenCalledWith('0');
    expect(ask).not.toHaveBeenCalled();
  });

  /** 返事を止めておく問い合わせ（abort を見張る） */
  const pending = () => {
    const signals: AbortSignal[] = [];
    const ask = vi.fn((_no: string, { signal }: { signal: AbortSignal }) => new Promise<FieldPlateCandidatesResult>((res) => {
      signals.push(signal);
      signal.addEventListener('abort', () => res({ aborted: true }));
    }));
    return { ask, signals };
  };

  it('問い合わせ中に「車番はあとで」→ 問い合わせを止め、車番が空の車を 1 台だけ作る（候補も一言も出さない）', async () => {
    const { ask, signals } = pending();
    const { createWork } = await decide('10', (port) => { port.plateCandidates = ask; });
    fireEvent.click(screen.getByTestId('field-plate-later'));
    await waitFor(() => expect(createWork).toHaveBeenCalledWith(''));
    expect(signals[0].aborted).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(createWork).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });

  it('問い合わせ中に「キャンセル」→ 問い合わせを止め、何も作らない（一言も出さない）', async () => {
    const { ask, signals } = pending();
    const { createWork } = await decide('10', (port) => { port.plateCandidates = ask; });
    fireEvent.click(within(screen.getByTestId('field-numpad')).getByText('キャンセル'));
    expect(signals[0].aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(createWork).not.toHaveBeenCalled();
    expect(screen.queryByTestId('field-numpad')).toBeNull();
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });

  it('「車番はあとで」の車に後から車番を入れても候補を出す・押せばその車へ車番と車両詳細を書く（新しい車は作らない）', async () => {
    const port = createFakeFieldPort('input');
    const create = vi.spyOn(port, 'createWork');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    await waitFor(() => expect(create).toHaveBeenCalledWith(''));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    fireEvent.click(await screen.findByTestId('field-plate-not-yet'));
    const np = within(screen.getByTestId('field-numpad'));
    fireEvent.click(np.getByLabelText('1')); fireEvent.click(np.getByLabelText('0'));
    fireEvent.click(np.getByText('決定'));
    const sheet = await screen.findByTestId('field-plate-cands');
    expect(amend).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByTestId('field-plate-cand-fix'));
    expect(screen.getByTestId('field-numpad-value').textContent).toBe('10');
    expect(screen.queryByTestId('field-plate-later')).toBeNull(); // 直しても後から入れる鍵盤のまま
    fireEvent.click(within(screen.getByTestId('field-numpad')).getByText('決定'));
    fireEvent.click((await screen.findAllByTestId('field-plate-cand'))[1]);
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(1));
    expect(amend.mock.calls[0][1]).toEqual({ region: '湘南', plateClass: '400', kana: 'さ' });
    expect(amend.mock.calls[0][2]).toBe('10');
    expect(create).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId('field-plate-not-yet')).toBeNull());
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
  });

  it('🔴 直した車番を候補の車両詳細つきで決めたら、「元に戻す」は車番も車両詳細も前の車へ戻す（A 11-05）', async () => {
    const port = createFakeFieldPort('input');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    const np = within(screen.getByTestId('field-numpad'));
    fireEvent.click(np.getByLabelText('1')); fireEvent.click(np.getByLabelText('0'));
    fireEvent.click(np.getByText('決定'));
    fireEvent.click((await screen.findAllByTestId('field-plate-cand'))[1]);
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(1));
    expect(amend.mock.calls[0][1]).toEqual({ region: '湘南', plateClass: '400', kana: 'さ' });
    await waitFor(() => expect(screen.getByTestId('field-undo').textContent).toContain('1234'));
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(2));
    expect(amend.mock.calls[1][1]).toEqual({ region: '姫路', plateClass: '400', kana: 'あ' });
    expect(amend.mock.calls[1][2]).toBe('1234');
  });

  it('問い合わせ中に数字を直したら、前の問い合わせは捨てる（古い車番で作らない・候補も一言も出さない）', async () => {
    const signals: AbortSignal[] = [];
    const ask = vi.fn((no: string, { signal }: { signal: AbortSignal }) => new Promise<FieldPlateCandidatesResult>((res) => {
      signals.push(signal);
      setTimeout(() => res({ ok: true, number: no, items: [{ number: no, region: '湘南', class: '483', kana: 'ぬ' }] }), 100);
    }));
    const { createWork } = await decide('10', (port) => { port.plateCandidates = ask; });
    fireEvent.click(within(screen.getByTestId('field-numpad')).getByLabelText('8'));
    expect(signals[0].aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByTestId('field-numpad-value').textContent).toBe('108');
    expect(createWork).not.toHaveBeenCalled();
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });

  it('後から車番を入れる鍵盤でも、問い合わせ中に数字を直したら前の問い合わせは捨てる（その車を古い車番で書き換えない）', async () => {
    const port = createFakeFieldPort('input');
    const signals: AbortSignal[] = [];
    port.plateCandidates = vi.fn((no: string, { signal }: { signal: AbortSignal }) => new Promise<FieldPlateCandidatesResult>((res) => {
      signals.push(signal);
      setTimeout(() => res({ ok: true, number: no, items: [{ number: no, region: '湘南', class: '483', kana: 'ぬ' }] }), 100);
    }));
    const create = vi.spyOn(port, 'createWork');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    await waitFor(() => expect(create).toHaveBeenCalledWith(''));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    fireEvent.click(await screen.findByTestId('field-plate-not-yet'));
    const np = within(screen.getByTestId('field-numpad'));
    fireEvent.click(np.getByLabelText('1')); fireEvent.click(np.getByLabelText('0'));
    fireEvent.click(np.getByText('決定'));
    fireEvent.click(np.getByLabelText('8'));
    expect(signals[0].aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByTestId('field-numpad-value').textContent).toBe('108');
    expect(amend).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });

  it('問い合わせ中に通信が切れたら、問い合わせを止める（切れた後に候補も一言も出さない・車も作らない）', async () => {
    const signals: AbortSignal[] = [];
    let setOnline: (o: boolean) => void = () => undefined;
    const { createWork } = await decide('10', (port) => {
      port.plateCandidates = vi.fn((no: string, { signal }: { signal: AbortSignal }) => new Promise<FieldPlateCandidatesResult>((res) => {
        signals.push(signal);
        setTimeout(() => res({ ok: true, number: no, items: [{ number: no, region: '湘南', class: '483', kana: 'ぬ' }] }), 100);
      }));
      const sub = port.subscribe.bind(port);
      port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
    });
    act(() => setOnline(false));
    expect(signals[0].aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(createWork).not.toHaveBeenCalled();
    expect(screen.queryByTestId('field-plate-cands')).toBeNull();
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
    expect(screen.queryByTestId('field-toast')).toBeNull();
  });
});

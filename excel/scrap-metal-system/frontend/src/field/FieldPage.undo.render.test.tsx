// @vitest-environment jsdom
//
// 外場の「元に戻す」・明細をクリア・総重量の ×（大王 11-01 改動清单 第二版 第 3・4・5 条・D 草稿 AMLUzjtuwgaHBu9hg1eVwr）。
// 消す・直すは確認なしで即座に効き、下に黒い条が 15 秒浮かぶ。戻せるのは最近の 1 回だけ。条は浮き層（裁定 111）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const key = (k: string) => fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText(`key ${k}`));
const rows = () => screen.getAllByTestId('field-row');
const gross = (i: number) => rows()[i].querySelector('input[data-wcell]') as HTMLInputElement;
const grossValues = () => rows().map((r) => (r.querySelector('input[data-wcell]') as HTMLInputElement | null)?.value ?? '');
const bar = () => screen.queryByTestId('field-undo');
const undo = () => fireEvent.click(screen.getByTestId('field-undo-btn'));
const openMenu = () => fireEvent.click(screen.getByTestId('field-menu'));

/** waitFor の後始末の 0ms タイマーを、React の被動 effect より先に走らせる（負荷が高い CI ではこの順になる）。戻り値で元へ戻す */
function zeroTimersFirst() {
  const orig = globalThis.setTimeout;
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (!ms) { queueMicrotask(fn); return 0; }
    return (orig as unknown as (...x: unknown[]) => unknown)(fn, ms, ...rest);
  }) as unknown as typeof setTimeout);
  return () => spy.mockRestore();
}

async function start() {
  const port = createFakeFieldPort('input');
  const saveRow = vi.spyOn(port, 'saveRow');
  const removeRow = vi.spyOn(port, 'removeRow');
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findByDisplayValue('120.0');
  return { port, saveRow, removeRow };
}

describe('明細をクリア（⋯ の中・確認なし・車番は残す）', () => {
  it('🔴 ⋯ の「この来場を削除」の上に「明細をクリア」と一言', async () => {
    await start();
    openMenu();
    const list = screen.getByTestId('field-menu-list');
    const items = Array.from(list.querySelectorAll('[role="menuitem"]')).map((b) => b.getAttribute('data-testid'));
    expect(items.indexOf('field-clear-items')).toBeGreaterThanOrEqual(0);
    expect(items.indexOf('field-clear-items')).toBeLessThan(items.indexOf('field-discard'));
    const item = within(list).getByTestId('field-clear-items');
    expect(item.textContent).toBe('明細をクリア');
    expect(item.nextElementSibling?.textContent).toBe('品目を全部消します・車番と車両詳細は残ります');
  });

  it('🔴 押すと全部の行を消し（確認框なし）、条「明細 3 品目をクリアしました」→「元に戻す」で 3 行とも書き戻す', async () => {
    const { saveRow, removeRow } = await start();
    openMenu();
    fireEvent.click(screen.getByTestId('field-clear-items'));
    expect(screen.queryByTestId('field-discard-dialog')).toBeNull();
    await waitFor(() => expect(removeRow).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByDisplayValue('120.0')).toBeNull());
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(bar()!.textContent).toContain('明細 3 品目をクリアしました（来場は残っています）');
    expect(bar()!.getAttribute('data-no-jump')).toBe('float');
    // 車番のタブは残る
    expect(screen.getAllByTestId('field-tab').some((t) => t.textContent?.includes('1234'))).toBe(true);
    undo();
    expect(bar()).toBeNull();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(3));
    expect(saveRow.mock.calls.map((c) => [c[1].productId, c[1].gross, c[1].readingId])).toEqual([['1', '120', null], ['2', '860', null], ['3', '35.5', null]]);
    await screen.findByDisplayValue('120.0');
    expect(screen.getByDisplayValue('860.0')).toBeTruthy();
  });

  it('🔴 書き戻しの途中で別のタブへ移っても、残りの行を移った先の来場へ書かない（#1266 Codex P1）', async () => {
    const port = createFakeFieldPort('input');
    const real = port.saveRow.bind(port);
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    let held = false;
    const saveRow = vi.spyOn(port, 'saveRow').mockImplementation(async (tab, row) => { if (held) await gate; return real(tab, row); });
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openMenu();
    fireEvent.click(screen.getByTestId('field-clear-items'));
    await waitFor(() => expect(bar()).not.toBeNull());
    held = true;
    const origin = screen.getAllByTestId('field-tab').find((t) => t.classList.contains('on'))!;
    undo();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    const other = screen.getAllByTestId('field-tab').find((t) => t !== origin)!;
    fireEvent.click(other);
    await waitFor(() => expect(other.classList.contains('on')).toBe(true));
    release();
    await new Promise((ok) => setTimeout(ok, 1500));
    const originKey = saveRow.mock.calls[0][0].key;
    expect(saveRow.mock.calls.every((c) => c[0].key === originKey)).toBe(true);
  });

  it('🔴 条は 15 秒で消え、別のタブへ移っても消える', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    openMenu();
    fireEvent.click(screen.getByTestId('field-clear-items'));
    await waitFor(() => expect(bar()).not.toBeNull());
    // 15 秒の時計は被動 effect で動き出す。条が見えただけで進めると、時計が動く前の 14 秒が無駄になる（CI で時々赤）
    await act(async () => {});
    act(() => { vi.advanceTimersByTime(14000); });
    expect(bar()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(bar()).toBeNull();
  });

  it('別のタブへ移ると条は消える（別の来場の物を戻さない）', async () => {
    await start();
    openMenu();
    fireEvent.click(screen.getByTestId('field-clear-items'));
    await waitFor(() => expect(bar()).not.toBeNull());
    fireEvent.click(screen.getAllByTestId('field-tab').find((t) => t.textContent?.includes('56'))!);
    await waitFor(() => expect(bar()).toBeNull());
  });
});

describe('総重量の格の ×', () => {
  it('🔴 値のある総重量にだけ ×・押すと確認なしで空に・条「1 行目 込銅（上） の総重量を消しました」→ 戻すと書き戻す', async () => {
    const { saveRow, removeRow } = await start();
    expect(rows()[0].querySelector('[data-testid="field-gross-x"]')).not.toBeNull();
    fireEvent.click(rows()[0].querySelector('[data-testid="field-gross-x"]')!);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull(); // × は格を開かない
    await waitFor(() => expect(removeRow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(grossValues()).toContain(''));
    // 消した行は 1 行目のまま（読取を外しても末尾へ飛ばない・裁定 111）
    expect(grossValues()[0]).toBe('');
    expect(rows()[0].textContent).toContain('込銅（上）');
    expect(bar()!.textContent).toContain('1 行目 込銅（上） の総重量を消しました');
    // 空の格には × を出さない
    const emptyRow = rows().find((r) => (r.querySelector('input[data-wcell]') as HTMLInputElement).value === '')!;
    expect(emptyRow.querySelector('[data-testid="field-gross-x"]')).toBeNull();
    undo();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productId: '1', gross: '120' });
    await screen.findByDisplayValue('120.0');
  });
});

describe('元に戻すは画面に出た瞬間から効く', () => {
  it('🔴 描画の直後（被動 effect の前）に押しても書き戻す。CI で時々赤かった形を決まって起こす', async () => {
    const { saveRow } = await start();
    fireEvent.click(rows()[0].querySelector('[data-testid="field-gross-x"]')!);
    const release = zeroTimersFirst();
    await waitFor(() => expect(grossValues()[0]).toBe(''));
    release();
    undo();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productId: '1', gross: '120' });
  });
});

describe('重量を直したとき・行を消したとき', () => {
  it('🔴 総重量を打ち直して「決定」→ 条「1 行目 込銅（上） の重量を直しました」→ 戻すと元の 120 を書く', async () => {
    const { saveRow } = await start();
    tap(gross(0));
    key('1'); key('5'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ gross: '150' });
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(bar()!.textContent).toContain('1 行目 込銅（上） の重量を直しました');
    undo();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    expect(saveRow.mock.calls[1][1]).toMatchObject({ key: 'a', gross: '120' });
    await screen.findByDisplayValue('120.0');
  });

  it('同じ値のまま「決定」では条を出さない', async () => {
    const { saveRow } = await start();
    tap(gross(0));
    key('1'); key('2'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(saveRow).not.toHaveBeenCalled();
    expect(bar()).toBeNull();
  });

  it('🔴 行の ✕（確認は従来どおり）で消すと条「2 行目 鉄くず（H2） を消しました」→ 戻すと同じ品と重量で書き直す', async () => {
    const { saveRow, removeRow } = await start();
    fireEvent.click(rows()[1].querySelector('[data-testid="field-row-x"]')!);
    fireEvent.click(screen.getByTestId('field-row-ask-yes'));
    await waitFor(() => expect(removeRow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(bar()!.textContent).toContain('2 行目 鉄くず（H2） を消しました');
    undo();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productId: '2', gross: '860', dustRate: '5', readingId: null });
    await screen.findByDisplayValue('860.0');
  });
});

describe('条は手を塞がない（大王 11-13 問答卡「不挡手」）', () => {
  const editGross = async (saveRow: ReturnType<typeof vi.spyOn>, next = false) => {
    tap(gross(0));
    key('1'); key('5'); key('0');
    fireEvent.click(screen.getByTestId(next ? 'field-weight-decide-next' : 'field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
  };

  it('🔴 「決定→次の品目」で品名の層が開いている間は条を出さない（枡の上に浮かない）・層を閉じれば 15 秒の内はまた出る', async () => {
    const { saveRow } = await start();
    await editGross(saveRow, true);
    await screen.findByTestId('field-product-sheet');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bar()).toBeNull();
    fireEvent.click(screen.getByTestId('field-pick-close'));
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(bar()!.textContent).toContain('1 行目 込銅（上） の重量を直しました');
  });

  it('🔴 重量の鍵盤を開いている間も出さない・取消で閉じれば 15 秒の内はまた出る（A #1618 意見・大王の名指しの層）', async () => {
    const { saveRow } = await start();
    await editGross(saveRow);
    await waitFor(() => expect(bar()).not.toBeNull());
    fireEvent.click(gross(1)); // pointerdown を出さない＝「外を押せば下がる」ではなく層で隠れることだけを見る
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    expect(bar()).toBeNull();
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('取消'));
    await waitFor(() => expect(screen.queryByTestId('field-weight-pad')).toBeNull());
    expect(bar()).not.toBeNull();
  });

  it('🔴 ⋯ を開いている間も出さない（層は全部同じ）', async () => {
    const { saveRow } = await start();
    await editGross(saveRow);
    await waitFor(() => expect(bar()).not.toBeNull());
    openMenu();
    expect(bar()).toBeNull();
  });

  it('🔴 明細の画面で条の外を押すと条は下がり、その一押しはそのまま効く（重量の格なら鍵盤が開く）', async () => {
    const { saveRow } = await start();
    await editGross(saveRow);
    await waitFor(() => expect(bar()).not.toBeNull());
    tap(gross(1));
    expect(bar()).toBeNull();
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    // 下げた条は鍵盤を閉じても戻らない
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bar()).toBeNull();
  });

  it('🔴 条が描かれた直後（被動 effect の前）に外を押しても下がる。CI で時々赤かった形を決まって起こす', async () => {
    const { saveRow } = await start();
    const release = zeroTimersFirst();
    await editGross(saveRow);
    await waitFor(() => expect(bar()).not.toBeNull());
    release();
    tap(gross(1));
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    // 鍵盤が開いている間は層で隠れるので、下がったかどうかは閉じてから分かる
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bar()).toBeNull();
  });

  it('🔴 条の「元に戻す」を押せば戻す（条の中は下げない）', async () => {
    const { saveRow } = await start();
    await editGross(saveRow);
    await waitFor(() => expect(bar()).not.toBeNull());
    tap(screen.getByTestId('field-undo-btn'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    expect(saveRow.mock.calls[1][1]).toMatchObject({ key: 'a', gross: '120' });
  });
});

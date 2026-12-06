// @vitest-environment jsdom
//
// 手袋版 ③（裁定 259〔仮番〕・PR4 の接線）: 重量鍵盤は全画面の電卓。取消は釦・「＋」は総重量だけで書くのは合計（265）・
// 「決定→次の品目」は書いてから次の行の品名を開く・「決定して送信」は書いてから送る（送信の可否は下の帯の送信釦と同じ・249）
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { FieldPortError } from './fieldPort';

afterEach(cleanup);

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(k === '+' ? 'key plus' : `key ${k}`));
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const grossCells = () => screen.getAllByTestId('field-cell-gross');

describe('全画面の重量鍵盤（手袋版 ③）', () => {
  it('総重量を押すと全画面で開き「＋」がある・「.5」は無い。「引く」（皮重）には「＋」が無い', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(grossCells()[0]);
    expect(screen.getByTestId('field-weight-pad').getAttribute('data-full')).toBe('1');
    expect(pad().getByLabelText('key plus')).toBeTruthy();
    expect(pad().queryByLabelText('key .5')).toBeNull();
    fireEvent.click(screen.getByTestId('field-weight-cancel'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    tap(grossCells()[0]);
    fireEvent.click(screen.getByTestId('field-pad-tab-ded')); // 紙のメモ版: 皮重は鍵盤の「引く」の札
    expect(pad().queryByLabelText('key plus')).toBeNull();
  });

  it('「＋」で足すと合計だけを書く（経過は書かない・裁定 265）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(grossCells()[0]);
    key('1'); key('2'); key('0'); key('+'); key('8'); key('5');
    expect(screen.getByTestId('field-weight-pad-process').textContent).toMatch(/120\s*\+\s*85/);
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(Number(saveRow.mock.calls[0][1].gross)).toBe(205);
    expect(String(saveRow.mock.calls[0][1].gross)).not.toContain('+');
  });

  it('「取消」は何も書かずに閉じ、打った字は元へ戻る', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(grossCells()[0]);
    key('9'); key('9');
    fireEvent.click(screen.getByTestId('field-weight-cancel'));
    await new Promise((r) => setTimeout(r, 100));
    expect(saveRow).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('120.0')).toBeTruthy();
  });

  it('「決定→次の品目」: 打った値を書いてから、新しい行の品名を開く', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(grossCells()[0]);
    key('1'); key('5'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-decide-next'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(Number(saveRow.mock.calls[0][1].gross)).toBe(150);
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
  });

  it('🔴「決定して送信」: 書けなかったら送らない（旧い重さのまま内場へ送らない・Codex #1566 P1）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow').mockRejectedValue(new FieldPortError('X', false));
    const send = vi.spyOn(port, 'send');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(grossCells()[0]);
    key('1'); key('3'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-decide-send'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    await new Promise((r) => setTimeout(r, 50));
    expect(send).not.toHaveBeenCalled();
  });

  it('「決定して送信」: 打った値を書いてから送る（送った来場の行は打った値）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    const send = vi.spyOn(port, 'send');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(grossCells()[0]);
    key('1'); key('3'); key('0');
    const sd = screen.getByTestId('field-weight-decide-send') as HTMLButtonElement;
    expect(sd.disabled).toBe(false);
    fireEvent.click(sd);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(saveRow).toHaveBeenCalledTimes(1);
    expect(saveRow.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
    expect(Number(send.mock.calls[0][0].rows[0].gross)).toBe(130);
  });

  it('車番が無い来場では「決定して送信」は灰で「車番を入れると送れます」・押しても送らない（249）', async () => {
    const port = createFakeFieldPort('input');
    const send = vi.spyOn(port, 'send');
    render(<FieldPage port={port} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    await screen.findByTestId('field-plate-not-yet');
    tap(await screen.findByTestId('field-add-gomi'));
    key('5'); key('0');
    const sd = screen.getByTestId('field-weight-decide-send') as HTMLButtonElement;
    expect(sd.disabled).toBe(true);
    expect(screen.getByTestId('field-weight-send-note').textContent).toBe('車番を入れると送れます');
    fireEvent.click(sd);
    await new Promise((r) => setTimeout(r, 200));
    expect(send).not.toHaveBeenCalled();
  });
});

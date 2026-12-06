// @vitest-environment jsdom
//
// 来場が 1 つも無くても、PC と同じく標签行に空の「新規」札を 1 枚置く（大王 10-26「和 PC 一样，至少要保证标签行有一个新建空标签」）。
// 朝いち（来場 0）と全部閉じた後の両方。車号欄は v2 から「車番を入れる」（0 は本物の車番・249）。押した時に初めて来場を作る（車番はあとで＝裁定 141）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldPort } from './fieldPort';

afterEach(cleanup);

const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
/** 見本の来場を全部消した端末（＝来場 0） */
const emptyPort = async (): Promise<FieldPort> => {
  const port = createFakeFieldPort('input');
  for (const t of await port.openTabs()) await port.discard(t);
  vi.spyOn(port, 'createWork');
  return port;
};

describe('来場 0 でも空の「新規」札', () => {
  it('朝いち：札は「新規」1 枚・車号は「車番を入れる」・重量の格は押せる（まだ来場は作らない）', async () => {
    const port = await emptyPort();
    render(<FieldPage port={port} initialLang="ja" />);
    const blank = await screen.findByTestId('field-tab-blank');
    expect(blank.textContent).toContain('新規');
    expect(screen.queryAllByTestId('field-tab')).toHaveLength(0);
    expect(screen.getByTestId('field-blank-vehicle').textContent).toBe('車番を入れる'); // v2: 0 は本物の車番なので 0000 を見せない（249・裁定 278〔仮番〕）
    expect(screen.getAllByTestId('field-blank-gross')[0]).toBeTruthy();
    expect(port.createWork).not.toHaveBeenCalled();
  });

  it('重量の格を押すと車番なしの来場を 1 つだけ作り、その格の鍵盤が開く（連打しても 2 つ作らない）', async () => {
    const port = await emptyPort();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-tab-blank');
    const cell = screen.getAllByTestId('field-blank-gross')[0].closest('td')!;
    fireEvent.click(cell);
    fireEvent.click(cell);
    await screen.findByTestId('field-weight-pad');
    expect(port.createWork).toHaveBeenCalledTimes(1);
    expect(port.createWork).toHaveBeenCalledWith('');
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('総重量');
    expect(screen.queryByTestId('field-tab-blank')).toBeNull();
    expect(screen.getAllByTestId('field-tab')).toHaveLength(1);
    // 連打の 2 回目は行も足さない（来場ができる前の押下ごとに行を足すと、鍵盤の外に空行が残る）
    expect(screen.getAllByTestId('field-row')).toHaveLength(1);
  });

  it('品名の釦を押すと来場を作って品目の層が開く', async () => {
    const port = await emptyPort();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-tab-blank');
    const pn = document.querySelector('tr.e button.pn')!;
    fireEvent.click(pn);
    await screen.findByTestId('field-product-sheet');
    expect(port.createWork).toHaveBeenCalledTimes(1);
  });

  it('品名の枠は全空行に出るが、「品名を選ぶ」の字は最初の空行だけ（#1164 A 意見）', async () => {
    const port = await emptyPort();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-tab-blank');
    const rows = Array.from(document.querySelectorAll('tr.e'));
    expect(rows.length).toBeGreaterThan(1);
    rows.forEach((tr) => expect(tr.querySelector('button.pn')).not.toBeNull());
    const withText = rows.filter((tr) => (tr.textContent ?? '').includes('品名を選ぶ'));
    expect(withText).toEqual([rows[0]]);
  });

  it('車両詳細を押すと来場を作ってから車両詳細の層が開く（blankPlate・#1164 A 意見）', async () => {
    const port = await emptyPort();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-tab-blank');
    fireEvent.click(screen.getByTestId('field-plate-btn'));
    await screen.findByTestId('field-plate-sheet');
    expect(port.createWork).toHaveBeenCalledTimes(1);
    expect(port.createWork).toHaveBeenCalledWith('');
    expect(screen.queryByTestId('field-tab-blank')).toBeNull();
  });

  it('車号の 0000 を押すと車番の鍵盤（＋と同じ・来場はまだ作らない）', async () => {
    const port = await emptyPort();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-tab-blank');
    fireEvent.click(screen.getByTestId('field-blank-vehicle'));
    expect(screen.queryByTestId('field-tab-blank')).toBeNull();
    expect(port.createWork).not.toHaveBeenCalled();
  });

  it('全部閉じた後も「新規」札が戻る', async () => {
    const port = createFakeFieldPort('lock');
    render(<FieldPage port={port} initialLang="ja" />);
    await waitFor(() => expect(screen.getAllByTestId('field-tab')).toHaveLength(2));
    expect(screen.queryByTestId('field-tab-blank')).toBeNull();
    for (const t of await port.openTabs()) await port.discard(t);
    await screen.findByTestId('field-tab-blank');
    expect(screen.queryAllByTestId('field-tab')).toHaveLength(0);
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    await waitFor(() => expect(screen.getByTestId('field-weight-pad').textContent).toContain('総重量'));
  });

  it('切れている間は「新規」札があっても押せない（来場を作らない）', async () => {
    const port = createFakeFieldPort('off');
    for (const t of await port.openTabs()) await port.discard(t);
    vi.spyOn(port, 'createWork');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByTestId('field-tab-blank');
    await waitFor(() => expect((screen.getByTestId('field-blank-vehicle') as HTMLButtonElement).disabled).toBe(true));
    expect(screen.queryAllByTestId('field-blank-gross')).toHaveLength(0);
    expect((screen.getByTestId('field-plate-btn') as HTMLButtonElement).disabled).toBe(true);
    expect(port.createWork).not.toHaveBeenCalled();
  });
});

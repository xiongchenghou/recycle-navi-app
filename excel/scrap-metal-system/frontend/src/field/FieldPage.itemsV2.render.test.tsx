// @vitest-environment jsdom
//
// v2 明細（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）：行番号の丸は次に押す行だけ青（.on）、
// 中身の無い格は .em（枠を描かない浅い灰）。状態で格の数・並びは変えない（裁定 111）。
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const key = (k: string) => fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText(`key ${k}`));
const trs = () => [...document.querySelectorAll('.fm-table tbody > tr')];
const onRows = () => trs().filter((tr) => tr.querySelector('.fm-rno.on'));

describe('v2 明細の行番号と空の格', () => {
  it('🔴 全部そろって次に押す格が無い間は青い丸も無い（母数: 実の行 3＋空行 1）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(trs().length).toBeGreaterThanOrEqual(4);
    expect(document.querySelectorAll('.fm-table .nx')).toHaveLength(0);
    expect(onRows()).toHaveLength(0);
  });

  it('🔴 次に押す格が出たら、その行の丸だけが青（重さ→品名、上の行の重さが空けばそちらへ移る）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(screen.getAllByTestId('field-blank-gross')[0]); // 空行の重さから打つ → 次はその行の品名
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(onRows()).toHaveLength(1));
    expect(onRows()[0].querySelector('.fm-nbx.nx')).toBeTruthy();
    const rows = screen.getAllByTestId('field-row');
    const x0 = rows[0].querySelector('[data-testid="field-gross-x"]') as HTMLButtonElement;
    await waitFor(() => expect(x0.disabled).toBe(false));
    fireEvent.click(x0); // 1 行目の重さを消す → 次は 1 行目
    await waitFor(() => expect(onRows()[0]).toBe(screen.getAllByTestId('field-row')[0]));
    expect(onRows()).toHaveLength(1);
    expect(trs().every((tr) => tr.querySelectorAll('.fm-rno').length === 1)).toBe(true);
  });

  it('🔴 空行の品名・重さは .em、入った格は .em ではない（格の数は同じ）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const rows = [...document.querySelectorAll('.fm-table tbody > tr')];
    const filled = rows[0];
    const blank = rows[rows.length - 1];
    expect(filled.querySelector('.fm-nbx')!.classList.contains('em')).toBe(false);
    expect(filled.querySelector('.fm-bx')!.classList.contains('em')).toBe(false);
    // 空行: 光っていない格は .em
    for (const el of blank.querySelectorAll('.fm-nbx, .fm-bx')) {
      expect(el.classList.contains('em') || el.classList.contains('nx'), el.className).toBe(true);
    }
    expect(blank.querySelectorAll('.fm-nbx, .fm-bx').length).toBe(filled.querySelectorAll('.fm-nbx, .fm-bx').length);
  });

  it('🔴 既に在る行（2 行目以降も）でも、空いた重さ・空いた品名は光っていなければ .em（A #1666 の残り意見）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    // 空行の重さだけ打つ → 品名の無い行ができる（次は その行の品名）
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(onRows()).toHaveLength(1));
    const nameless = () => screen.getAllByTestId('field-row')[3];
    expect(nameless().querySelector('.fm-nbx')!.className).toMatch(/\bnx\b/);
    // 2 行目の重さを消す → 光るのは上の 2 行目の重さ。4 行目の空の品名は光らず .em
    const x = screen.getAllByTestId('field-row')[1].querySelector('[data-testid="field-gross-x"]') as HTMLButtonElement;
    await waitFor(() => expect(x.disabled).toBe(false));
    fireEvent.click(x);
    const row2 = () => screen.getAllByTestId('field-row')[1];
    await waitFor(() => expect(row2().querySelector('.fm-bx')!.className).toMatch(/\bnx\b/));
    expect(document.querySelectorAll('.fm-table .nx')).toHaveLength(1);
    expect(nameless().querySelector('.fm-nbx')!.className).toMatch(/\bem\b/);
    // 入っている格は .em にしない
    expect(nameless().querySelector('.fm-bx')!.className).not.toMatch(/\bem\b/);
    expect(screen.getAllByTestId('field-row')[0].querySelector('.fm-nbx')!.className).not.toMatch(/\bem\b/);
  });

  it('🔴 品名だけ選んだ行（4 行目）の空の重さも、光っていなければ .em（A #1666 の残り意見）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const blanks = screen.getAllByTestId('field-blank-name');
    fireEvent.click(blanks[blanks.length - 1]);
    const sheet = await screen.findByTestId('field-product-sheet');
    if (within(sheet).queryByTestId('field-usual-all')) fireEvent.click(within(sheet).getByTestId('field-usual-all'));
    const cat = within(sheet).queryAllByTestId('field-cat').find((c) => !c.hasAttribute('disabled'));
    if (cat) fireEvent.click(cat);
    fireEvent.click(within(sheet).getAllByTestId('field-pick-item')[0]);
    await waitFor(() => expect(screen.getAllByTestId('field-row')).toHaveLength(4));
    // 品名を選ぶと重さの鍵盤が開く（その格は focus 中で光らない）→ 打たずに閉じる
    const cancel = screen.queryByTestId('field-weight-cancel');
    if (cancel) fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByTestId('field-weight-pad')).toBeNull());
    const row4 = () => screen.getAllByTestId('field-row')[3];
    await waitFor(() => expect(row4().querySelector('.fm-bx')!.className).toMatch(/\bnx\b/));
    // 2 行目の重さを消す → 光るのは上の 2 行目。4 行目の空の重さは .em
    const x = screen.getAllByTestId('field-row')[1].querySelector('[data-testid="field-gross-x"]') as HTMLButtonElement;
    await waitFor(() => expect(x.disabled).toBe(false));
    fireEvent.click(x);
    await waitFor(() => expect(screen.getAllByTestId('field-row')[1].querySelector('.fm-bx')!.className).toMatch(/\bnx\b/));
    expect(document.querySelectorAll('.fm-table .nx')).toHaveLength(1);
    expect(row4().querySelector('.fm-bx')!.className).toMatch(/\bem\b/);
    expect(row4().querySelector('.fm-nbx')!.className).not.toMatch(/\bem\b/);
  });
});

// @vitest-environment jsdom
//
// 重量の格を「入力の枠」に見せる＋次に押す格を青枠（裁定 122 ③・D 草稿 GRNvKW4 提示字 C＋動き ③）。
// 青枠は一か所だけ・鍵盤が開いている間は出さない・3 回光って止まる（無限に光らない）・行き先が変われば一度だけ光り直す。
// 紙のメモ版（11-12）で行き先は重さだけでなく車番・品名にも広げた（光るのは次の 1 か所）。
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fieldCss from './field.css?raw';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';

afterEach(cleanup);

const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const glows = () => Array.from(document.querySelectorAll('.fm-table .nx, .fm-vno.nx')); // 鍵盤の「決定→次の品目」（.nx）は数えない
const key = (k: string) => fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText(`key ${k}`));
const rowAt = (i: number) => screen.getAllByTestId('field-row')[i];
const grossOf = (i: number) => rowAt(i).querySelector('input[data-wcell]') as HTMLInputElement;
/** 行の総重量を消す（× ＝確認なし・元に戻すが出る）→ その行が「重さがまだ」になる */
const clearGross = async (i: number) => {
  await waitFor(() => expect((rowAt(i).querySelector('[data-testid="field-gross-x"]') as HTMLButtonElement).disabled).toBe(false)); // 前の書き込みの返事を待つ
  fireEvent.click(rowAt(i).querySelector('[data-testid="field-gross-x"]')!);
  await waitFor(() => expect(grossOf(i).value).toBe(''));
};

// 紙のメモ版（大王 11-12 問答卡「全部照稿」④）: 光るのは次の 1 か所だけ —— 来場が無ければ車番・上から最初に足りない品名か重さ・そろえば何も光らない（次は送信）
describe('次に押す格（青枠・光るのは 1 か所）', () => {
  it('🔴 全部そろった来場では何も光らない（空行も光らせない＝次は送信）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.getAllByTestId('field-row')).toHaveLength(3); // 母数: 3 行とも品名と重さがある
    expect(glows()).toHaveLength(0);
    expect((screen.getAllByTestId('field-blank-gross')[0] as HTMLInputElement).placeholder).toBe('');
  });

  it('🔴 重さが無い行があれば、その行の重さだけが光る・字は「ここをタップ」', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await clearGross(1);
    expect(glows()).toHaveLength(1);
    expect(glows()[0].contains(grossOf(1))).toBe(true);
    expect(grossOf(1).placeholder).toBe('ここをタップ');
  });

  it('🔴 品名が無い行（重さから打った行）は品名が光る・重さより上の行が先', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(screen.getAllByTestId('field-blank-gross')[0]); // 空行の重さから
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    const rows = screen.getAllByTestId('field-row');
    expect(glows()).toHaveLength(1);
    expect(glows()[0].classList.contains('fm-nbx')).toBe(true);
    expect(rows[rows.length - 1].contains(glows()[0])).toBe(true);
    await clearGross(0); // 上の行の重さが空くと、そちらが先
    expect(glows()).toHaveLength(1);
    expect(glows()[0].contains(grossOf(0))).toBe(true);
  });

  it('🔴 来場が無ければ光るのは車番の 0000 だけ', async () => {
    const port = createFakeFieldPort('input');
    for (const t of await port.openTabs()) await port.discard(t);
    render(<FieldPage port={port} initialLang="ja" />);
    const veh = await screen.findByTestId('field-blank-vehicle');
    expect(glows()).toEqual([veh]);
  });

  it('鍵盤が開いている間は光らせない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await clearGross(0);
    tap(grossOf(0));
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    expect(glows()).toHaveLength(0);
  });

  it('3 回光ったら止まる（無限にしない）・行き先が変われば一度だけ光り直す', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await clearGross(0);
    expect(glows()[0].classList.contains('nxa')).toBe(true);
    // jsdom は WebkitAnimation を持つので React は webkitAnimationEnd を聴く（実機は animationend）
    fireEvent(glows()[0], new Event('webkitAnimationEnd', { bubbles: true }));
    expect(glows()).toHaveLength(1);
    expect(glows()[0].classList.contains('nxa')).toBe(false);
    // 1 行目の重さを打つ → そろって何も光らない → 空行の重さから行を足す → その行の品名へ移り、一度だけ光り直す
    tap(grossOf(0));
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(glows()).toHaveLength(0);
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    key('7');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(glows()).toHaveLength(1);
    expect(glows()[0].classList.contains('fm-nbx')).toBe(true);
    expect(glows()[0].classList.contains('nxa')).toBe(true);
  });

  it('言語に従う（中文「点这里」）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="zh" />);
    await screen.findByDisplayValue('120.0');
    await clearGross(0);
    expect(grossOf(0).placeholder).toBe('点这里');
  });

  it('通信が切れたら光らせない（重さが空の行が残っていても）', async () => {
    const port = createFakeFieldPort('input');
    let setOnline: (o: boolean) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await clearGross(0);
    expect(glows()).toHaveLength(1);
    act(() => setOnline(false));
    expect(glows()).toHaveLength(0);
  });

  it('内場が変えた格（td.chg）は枠の中まで黄色く光る（白い枠で fmChg を隠さない）', () => {
    expect(fieldCss.length).toBeGreaterThan(1000);
    expect(fieldCss).toMatch(/\.fm-table td\.chg \.fm-bx\{[^}]*animation:fmChg/);
  });
});


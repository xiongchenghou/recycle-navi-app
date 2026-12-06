// @vitest-environment jsdom
//
// 手袋版 ④（裁定 259〔仮番〕Q4・PR5 の接線）: 押した音（重量鍵盤・車番の鍵盤・品名）・保存の音（「決定」で書けた・送信できた）・
// 警告の音（上の赤い帯が出た瞬間に 1 回）・「⋯ → 音の設定」で設定の面板
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { FieldPortError } from './fieldPort';
import { catsBox } from './fieldRows.testHelper';

const sounds = vi.hoisted(() => ({ played: [] as string[] }));
vi.mock('./fieldSound', async (orig) => ({
  ...(await orig<typeof import('./fieldSound')>()),
  playFieldSound: (kind: string) => { sounds.played.push(kind); return 'played'; },
}));
beforeEach(() => { sounds.played = []; });
afterEach(cleanup);

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(`key ${k}`));
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const count = (k: string) => sounds.played.filter((x) => x === k).length;

describe('外場の音の接線（手袋版 ④）', () => {
  it('重量鍵盤の数字は押すたびに押した音・「決定」で書けたら保存の音', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(screen.getAllByTestId('field-cell-gross')[0]);
    key('1'); key('3'); key('0');
    expect(count('key')).toBe(3);
    expect(count('save')).toBe(0);
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(count('save')).toBe(1));
  });

  it('書けなかった「決定」は保存の音を鳴らさず、赤い帯が出た時に警告の音を 1 回', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'saveRow').mockRejectedValue(new FieldPortError('X', false));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(screen.getAllByTestId('field-cell-gross')[0]);
    key('9');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(count('warn')).toBe(1));
    expect(count('save')).toBe(0);
  });

  it('送信できたら保存の音', async () => {
    const port = createFakeFieldPort('input');
    const send = vi.spyOn(port, 'send');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-send'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(count('save')).toBe(1));
  });

  it('車番の鍵盤も押すたびに押した音', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="numpad" />);
    const np = within(await screen.findByTestId('field-numpad'));
    fireEvent.click(np.getByLabelText('8')); fireEvent.click(np.getByLabelText('1'));
    expect(count('key')).toBe(2);
  });

  it('品名を選んだら押した音', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getAllByTestId('field-row')[0].querySelector('.fm-pname, [data-testid="field-row-product"]') ?? screen.getAllByTestId('field-row')[0].querySelector('button')!);
    const ps = await screen.findByTestId('field-product-sheet');
    fireEvent.click(within(catsBox()).getByText('アルミ'));
    const before = count('key');
    fireEvent.click(within(within(ps).getByTestId('field-pick-list')).getByText('アルミ缶'));
    expect(count('key')).toBe(before + 1);
  });

  it('つながっていたのが切れた瞬間に警告の音を 1 回・切れたままなら鳴らさない・戻って再び切れたらまた 1 回', async () => {
    const port = createFakeFieldPort('input');
    let setOnline: (o: boolean) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(count('warn')).toBe(0);
    act(() => setOnline(false));
    expect(count('warn')).toBe(1);
    act(() => setOnline(false));
    expect(count('warn')).toBe(1);
    act(() => setOnline(true));
    act(() => setOnline(false));
    expect(count('warn')).toBe(2);
  });

  it('「⋯ → 音の設定」で設定の面板が開き、閉じられる', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-menu-sound'));
    expect(screen.getByTestId('field-sound-settings')).toBeTruthy();
    expect(screen.getByText('押した音')).toBeTruthy();
    expect(screen.getByText('消せません')).toBeTruthy();
    fireEvent.click(screen.getByText('閉じる'));
    expect(screen.queryByText('押した音')).toBeNull();
  });
});

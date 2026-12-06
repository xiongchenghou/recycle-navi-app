// @vitest-environment jsdom
//
// 手袋版 PR3 流程（裁定 259〔仮番〕②「車番は 4 桁で自動決定」・⑧「押せば次の段へ自動」・実装方案 3 節）:
// 4 桁目で決まる／候補・車両詳細が済んだら第 1 行の品名を開く／品名を選んだら総重量の鍵盤を開く／
// 候補の無い新しい車の車両詳細に「車番を直す」／新しい車の車両詳細は何も選んでいない
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox } from './fieldRows.testHelper';
import fieldCss from './field.css?raw';

afterEach(cleanup);

type Port = ReturnType<typeof createFakeFieldPort>;

async function newCar(no: string, setup?: (port: Port) => void) {
  const port = createFakeFieldPort('input');
  setup?.(port);
  const createWork = vi.spyOn(port, 'createWork');
  const amendPlate = vi.spyOn(port, 'amendPlate');
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findByDisplayValue('120.0');
  fireEvent.click(screen.getByLabelText('新しい車'));
  const np = within(screen.getByTestId('field-numpad'));
  for (const k of no) fireEvent.click(np.getByLabelText(k));
  return { port, createWork, amendPlate };
}

const withCands = (no: string) => (port: Port) => {
  port.plateCandidates = async (v) => ({ ok: true, number: v, items: v === no ? [{ number: no, region: '姫路', class: '400', kana: 'え' }] : [] });
};

describe('手袋版 ② 車番は 4 桁目で決まる', () => {
  it('4 桁目を打った一押しで決まる（「決定」を押さない）', async () => {
    const { createWork } = await newCar('1234', (p) => { p.plateCandidates = undefined; });
    await waitFor(() => expect(createWork).toHaveBeenCalledWith('1234'));
    expect(screen.queryByTestId('field-numpad')).toBeNull();
  });

  it('1〜3 桁では決まらない（12 は 1234 の打ちかけかもしれない）・「決定」で決まる', async () => {
    const { createWork } = await newCar('123', (p) => { p.plateCandidates = undefined; });
    await new Promise((r) => setTimeout(r, 50));
    expect(createWork).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-numpad-value').textContent).toBe('123');
    fireEvent.click(within(screen.getByTestId('field-numpad')).getByText('決定'));
    await waitFor(() => expect(createWork).toHaveBeenCalledWith('123'));
  });

  it('0000 は 4 桁でも決まらない（0＝ナンバーなしは「決定」を押す）', async () => {
    const { createWork } = await newCar('0000', (p) => { p.plateCandidates = undefined; });
    await new Promise((r) => setTimeout(r, 50));
    expect(createWork).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-numpad')).toBeTruthy();
  });
});

describe('手袋版 ⑧ 押せば次の段へ自動', () => {
  it('候補を押す → その車で作り、第 1 行の品名がそのまま開く → 品名を選ぶ → 総重量の鍵盤が開く', async () => {
    const { createWork, amendPlate } = await newCar('4321', withCands('4321'));
    const tiles = await screen.findAllByTestId('field-plate-cand');
    expect(createWork).not.toHaveBeenCalled();
    fireEvent.click(tiles[0]);
    await waitFor(() => expect(amendPlate).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
    fireEvent.click(within(catsBox()).getByText('アルミ'));
    fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('総重量');
  });

  it('候補の「あとで」でも品名が開く', async () => {
    await newCar('4321', withCands('4321'));
    fireEvent.click(await screen.findByTestId('field-plate-cand-later'));
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
  });

  it('候補が無い新しい車: 車両詳細は何も選んでいない・「車番を直す」が在る・「あとで」で品名が開く', async () => {
    await newCar('5555', withCands('nothing'));
    const sheet = await screen.findByTestId('field-plate-sheet');
    expect(sheet.querySelectorAll('.fm-rn button.on')).toHaveLength(0);
    expect(within(sheet).getByTestId('field-plate-fix-no').textContent).toBe('車番を直す');
    fireEvent.click(within(sheet).getByTestId('field-plate-skip'));
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
  });

  it('「車番を直す」→ 前の車番を見せた鍵盤 → 4 桁で直し（元に戻せる）→ 品名が開く', async () => {
    const { amendPlate } = await newCar('5555', withCands('nothing'));
    fireEvent.click(within(await screen.findByTestId('field-plate-sheet')).getByTestId('field-plate-fix-no'));
    expect(screen.getByTestId('field-numpad-was').textContent).toContain('5555');
    const np = within(screen.getByTestId('field-numpad'));
    for (const k of '5556') fireEvent.click(np.getByLabelText(k));
    await waitFor(() => expect(amendPlate).toHaveBeenCalledTimes(1));
    expect(amendPlate.mock.calls[0][2]).toBe('5556');
    expect(await screen.findByTestId('field-undo-btn')).toBeTruthy();
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
  });

  it('車両詳細を入れて「決定」でも品名が開く・品名を閉じた後は二度と勝手に開かない', async () => {
    await newCar('5555', withCands('nothing'));
    const sheet = await screen.findByTestId('field-plate-sheet');
    fireEvent.click(sheet.querySelector('.fm-rn button')!); // 地名を 1 つ選んで
    fireEvent.click(sheet.querySelector('.ft .fm-btn.p')!);
    const ps = await screen.findByTestId('field-product-sheet');
    fireEvent.click(within(ps).getByTestId('field-pick-close'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
  });

  it('前からある来場で車両詳細を開いて閉じても品名は開かない（新しい車の流れだけ）・「車番を直す」も出さない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-plate-btn'));
    const sheet = screen.getByTestId('field-plate-sheet');
    expect(within(sheet).queryByTestId('field-plate-fix-no')).toBeNull();
    fireEvent.click(within(sheet).getByText('キャンセル'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
  });

  it('⋯「同じ車でもう 1 枚」の空の来場では品名を勝手に開かない（新しい車の流れではない）', async () => {
    const port = createFakeFieldPort('input');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-same-car-again'));
    await waitFor(() => expect(amend).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
  });

  it('空の「新規」札で車両詳細を開いて閉じても品名を勝手に開かない（新しい車の流れではない）', async () => {
    render(<FieldPage port={createFakeFieldPort('new')} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-plate-btn'));
    const sheet = await screen.findByTestId('field-plate-sheet');
    fireEvent.click(within(sheet).getByText('キャンセル'));
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
  });

  it('書いてあった行の品名を替えても鍵盤は開かない（総重量はもう在る）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getAllByTestId('field-row')[0].querySelector('.fm-pname, [data-testid="field-row-product"]') ?? screen.getAllByTestId('field-row')[0].querySelector('button')!);
    const ps = await screen.findByTestId('field-product-sheet');
    fireEvent.click(within(catsBox()).getByText('アルミ'));
    fireEvent.click(within(within(ps).getByTestId('field-pick-list')).getByText('アルミ缶'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
  });
});

describe('手袋版 候補は全画面の大きな札', () => {
  it('3 列・札 210px・車牌を大きく（CSS）', () => {
    const css = fieldCss.replace(/\s+/g, '');
    expect(css).toContain('.fm-cands.fm-cgrid{grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:210px');
    expect(css).toContain('.fm-cands.fm-cplate.n{font-size:46px}');
  });
});

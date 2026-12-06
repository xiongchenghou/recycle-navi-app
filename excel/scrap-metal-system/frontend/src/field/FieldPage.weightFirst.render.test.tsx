// @vitest-environment jsdom
//
// 品名より先に重量（大王 10-23 DT3 実測「车来了…他要卖什么我也不知道，第一时间需要录入总重量…没有先后顺序」）。
// 空行の重量欄はどれからでも押せる／品名を選んだら書く／品名の無い行は黙って抜いて送らない。車両詳細は「あとで」1 回で明細へ。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox, openDedField } from './fieldRows.testHelper';
import { localFieldDraftRows } from './fieldDraftRows';

afterEach(cleanup);

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(`key ${k}`));
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
type Adj = 'tare' | 'dustRate' | 'deduction';
/** 鍵盤の「引く」の 3 枚の testid（裁定 230〔仮番〕の 3 列・紙のメモ版 11-12 で鍵盤の中へ） */
const DED_ID = { tare: 'tare', dustRate: 'dust', deduction: 'deduction' } as const;
/** 空行の格を押す。紙のメモ版: 空行は重さだけ。皮重・ダスト・重量引は重さを押して鍵盤の「引く」から（人と同じ順） */
const blank = (f: 'gross' | Adj) => {
  tap(screen.getAllByTestId('field-blank-gross')[0]);
  if (f !== 'gross') {
    fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
    if (f !== 'tare') fireEvent.click(screen.getByTestId(`field-pad-ded-${DED_ID[f]}`));
  }
};
const lastRow = () => { const rs = screen.getAllByTestId('field-row'); return rs[rs.length - 1]; };
/** 行に出るのは引いた合計「引 −X kg」だけ */
const lastNote = () => lastRow().querySelector('[data-testid="field-ded-note"]')?.textContent ?? null;
const openLastAdj = (f: Adj) => openDedField(lastRow(), DED_ID[f]);
const rowCount = () => screen.getAllByTestId('field-row').length;
const lastRowInputs = () => {
  const rs = screen.getAllByTestId('field-row');
  return Array.from(rs[rs.length - 1].querySelectorAll('input[data-wcell]')) as HTMLInputElement[];
};

describe('品名を選ばずに重量から打てる（順番を問わない）', () => {
  it('空行の総重量を押せば品名なしで鍵盤が開き、「決定」で行に残る（後端へはまだ書かない・品名の欄に「品名を選ぶと保存」）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('gross');
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('総重量');
    key('1'); key('2'); key('5'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(rowCount()).toBe(before + 1);
    expect(lastRowInputs()[0].value).toBe('1250.0');
    expect(screen.getByTestId('field-need-product').textContent).toBe('品名を選ぶと保存');
    expect(saveRow).not.toHaveBeenCalled();
  });

  it('ダスト・重量引からでも始められる（総重量が先でなくてよい）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    blank('deduction');
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('重量引');
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(lastNote()).toBe('引 −5.0 kg');
    // 同じ行の総重量は後から押せる
    tap(lastRowInputs()[0]);
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('総重量');
  });

  it('後から品名を選ぶと、そこで後端へ書く。先に打ったダスト・重量引は品目の既定で消さない', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    blank('gross');
    key('8'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    openLastAdj('deduction');
    key('3');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(saveRow).not.toHaveBeenCalled();
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productName: 'アルミ缶', gross: '80', deduction: '3', readingId: null });
    await waitFor(() => expect(screen.queryByTestId('field-need-product')).toBeNull());
  });

  it('品名の無い行も行末の ✕ で消せる（端末の中だけの行なので後端へは何も送らない）', async () => {
    const port = createFakeFieldPort('input');
    const removeRow = vi.spyOn(port, 'removeRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('gross');
    key('6'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(rowCount()).toBe(before + 1);
    const xs = screen.getAllByTestId('field-row-x');
    fireEvent.click(xs[xs.length - 1]);
    fireEvent.click(screen.getByTestId('field-row-ask-yes'));
    await waitFor(() => expect(rowCount()).toBe(before));
    expect(screen.queryByTestId('field-need-product')).toBeNull();
    expect(removeRow).not.toHaveBeenCalled();
  });

  it('品名を先に選んだ行は、品目の既定ダスト（鉄 5%）が入る（空行の既定を 0 にすると既定が落ちる・A RETURN ①）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-next-row'));
    fireEvent.click(within(catsBox()).getByText('鉄類')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('鉄くず（H2）'));
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy(); // 選んだらそのまま総重量の鍵盤（手袋版）
    key('1'); key('0'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productName: '鉄くず（H2）', gross: '100', dustRate: '5', deduction: '0' });
  });

  it('皮重だけ打った品名待ちの行も「決定」で残る（皮重も重量・A RETURN ④）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('tare');
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(rowCount()).toBe(before + 1);
    expect(lastNote()).toBe('引 −5.0 kg');
    expect(screen.getByTestId('field-need-product').textContent).toBe('品名を選ぶと保存');
  });

  it('先に明示した 0 は、品目の既定ダスト（5% など）で上書きしない（Codex #1064 指摘）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    blank('gross');
    key('1'); key('0'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    openLastAdj('dustRate');
    key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('鉄類')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('鉄くず（H2）'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productName: '鉄くず（H2）', gross: '100', dustRate: '0' });
  });

  it('空行の欄を押して何も打たずに外を押したら、足した行は消える（空の行を残さない）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('tare');
    key('9');
    tap(screen.getByTestId('field-app'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(rowCount()).toBe(before);
  });

  it('何も打たずに「決定」でも空の行は残さない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('gross');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(rowCount()).toBe(before);
  });

  it('品名の無い行があるまま送信を押すと送らずに言う（黙って抜いて送らない）', async () => {
    const port = createFakeFieldPort('input');
    const send = vi.spyOn(port, 'send');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    blank('gross');
    key('4'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    fireEvent.click(screen.getByTestId('field-send'));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText('品名が選ばれていない行があります。品名を選んでから送信してください')).toBeTruthy();
  });

  it('画面の行が全部埋まっても空行が 1 つ残り、続けて品名なしで打てる（7 行まで・外場改動清单 第 7 条）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    while (rowCount() < 7) {
      expect(screen.getAllByTestId('field-blank-gross').length).toBeGreaterThan(0);
      blank('gross');
      key('1');
      fireEvent.click(screen.getByTestId('field-weight-done'));
    }
    expect(rowCount()).toBe(7);
    // 7 行目まで入れたら自動の空行は出さない。8 行目からは「＋ 行を追加」（釦は残る）
    expect(screen.queryAllByTestId('field-blank-gross')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('field-next-row'));
    expect(rowCount()).toBe(8);
  });

  it('通信が切れている間は空行の重量欄も押せない（品名の釦と同じ条件）', async () => {
    render(<FieldPage port={createFakeFieldPort('off')} initialLang="ja" />);
    await screen.findAllByTestId('field-tab');
    expect(screen.getAllByTestId('field-row').length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId('field-blank-gross')).toHaveLength(0);
  });
});

describe('品名待ちの行は端末に覚えておく（量った重量を落とさない・総司令 10-24）', () => {
  const memStorage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  };

  it('品名を選ぶ前に画面を作り直しても（再読み込み）、打った総重量の行が戻る', async () => {
    const storage = memStorage();
    const first = render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" drafts={localFieldDraftRows(storage)} />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('gross');
    key('1'); key('2'); key('5'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    first.unmount();
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" drafts={localFieldDraftRows(storage)} />);
    await screen.findByDisplayValue('120.0');
    expect(rowCount()).toBe(before + 1);
    expect(lastRowInputs()[0].value).toBe('1250.0');
    expect(screen.getByTestId('field-need-product').textContent).toBe('品名を選ぶと保存');
  });

  it('戻った行も品名を選べばそこで後端へ書き、端末の覚えから消える', async () => {
    const storage = memStorage();
    const first = render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" drafts={localFieldDraftRows(storage)} />);
    await screen.findByDisplayValue('120.0');
    blank('gross');
    key('8'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    first.unmount();
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" drafts={localFieldDraftRows(storage)} />);
    await screen.findByDisplayValue('120.0');
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productName: 'アルミ缶', gross: '80', readingId: null });
    await waitFor(() => expect(storage.getItem('field-draft-rows/1')).toBeNull());
  });

  it('鍵盤を開いて打っている途中の字は覚えない（外を押せば無かったことになる行を、作り直しで生き返らせない）', async () => {
    const storage = memStorage();
    const first = render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" drafts={localFieldDraftRows(storage)} />);
    await screen.findByDisplayValue('120.0');
    const before = rowCount();
    blank('gross');
    key('9'); key('9');
    first.unmount();
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" drafts={localFieldDraftRows(storage)} />);
    await screen.findByDisplayValue('120.0');
    expect(rowCount()).toBe(before);
  });
});

describe('車両詳細は「あとで（明細へ）」1 回で閉じる', () => {
  it('何も選ばずに押せば書かずに閉じる（3 段を 1 つずつ飛ばさない）', async () => {
    const port = createFakeFieldPort('new');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" initialSheet="plate" />);
    await screen.findAllByTestId('field-tab');
    fireEvent.click(screen.getByTestId('field-plate-skip'));
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
    expect(amend).not.toHaveBeenCalled();
  });

  it('地名だけ選んでから押せば、そこまでを書いて閉じる', async () => {
    const port = createFakeFieldPort('new');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findAllByTestId('field-tab');
    fireEvent.click(document.querySelector('button.fm-platebtn')!);
    fireEvent.click(within(screen.getByTestId('field-plate-sheet')).getByText(/^①/));
    const rg = within(screen.getByTestId('field-region'));
    fireEvent.click(rg.getByText('北海道'));
    fireEvent.click(rg.getByText('札幌'));
    fireEvent.click(screen.getByTestId('field-plate-skip'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(1));
    expect(amend.mock.calls[0][1]).toMatchObject({ region: '札幌' });
    expect(screen.queryByTestId('field-plate-sheet')).toBeNull();
  });
});

describe('車番はあとで（先に量る）（10-26 裁定 140）', () => {
  it('新しい車の鍵盤の黄色い釦で車番なしの来場ができ、「車番 未入力」の札・送信は灰色で「車番を入れると送れます」。札を押して車番を入れれば数字に替わり送れる', async () => {
    const port = createFakeFieldPort('input');
    const create = vi.spyOn(port, 'createWork');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    await waitFor(() => expect(create).toHaveBeenCalledWith(''));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    const tag = await screen.findByTestId('field-plate-not-yet');
    expect(tag.textContent).toContain('車番 未入力');
    expect(screen.getByTestId('field-status-line').textContent).toBe('車番を入れると送れます');
    expect((screen.getByTestId('field-send') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(tag);
    const np = within(screen.getByTestId('field-numpad'));
    expect(screen.queryByTestId('field-plate-later')).toBeNull(); // 後から入れる鍵盤に「あとで」は出さない
    fireEvent.click(np.getByLabelText('8')); fireEvent.click(np.getByLabelText('1')); fireEvent.click(np.getByLabelText('2'));
    fireEvent.click(np.getByText('決定'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(1));
    expect(amend.mock.calls[0][2]).toBe('812');
    await waitFor(() => expect(screen.queryByTestId('field-plate-not-yet')).toBeNull());
    expect((screen.getByTestId('field-send') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('field-status-line').textContent).not.toBe('車番を入れると送れます');
  });
});

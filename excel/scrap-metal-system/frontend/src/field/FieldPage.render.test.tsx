// @vitest-environment jsdom
//
// 外場モードの描画テスト（偽ポート）。画面に何が出て、打つと何が残るかだけを見る。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox } from './fieldRows.testHelper';
import type { FieldPortEvent } from './fieldPort';

afterEach(cleanup);

// 重量の欄は画面の鍵盤で打つ（系統の鍵盤は出さない・大王 10-21 主画面 (1)）
const padType = (input: HTMLInputElement, keys: string) => {
  fireEvent.click(input);
  const pad = within(screen.getByTestId('field-weight-pad'));
  for (const k of keys) fireEvent.click(pad.getByLabelText(`key ${k}`));
};
const padDone = () => fireEvent.click(screen.getByTestId('field-weight-done'));

describe('既存の行の重量を直せる（#920 査読 P1）', () => {
  it('後端に書いた行（readingId あり）へ打った字が戻らない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    padType(gross, '1234');
    expect(gross.value).toBe('1234');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText('key 5'));
    expect(gross.value).toBe('12345');
    padDone();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(gross.value).toBe('12345.0'); // 返りを待つ間も前の 120.0 へ戻らない
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(gross.value).toBe('12345.0');
  });
});

describe('日本語以外の車両はかなも読みで（#920 査読 P2）', () => {
  it('英語の画面は「Himeji 400 a」、下に日本語の原文', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="en" />);
    expect(await screen.findByText('Himeji 400 a')).toBeTruthy();
    expect(screen.getAllByText('姫路 400 あ').length).toBeGreaterThan(0);
  });
});

describe('内場が戻し中に強制印刷した（D 草稿 v2 f・大王 10-19「显示＋提醒改动」）', () => {
  function withEmit() {
    const port = createFakeFieldPort('input');
    let emit: (e: FieldPortEvent) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { emit = l; return sub(l, o); };
    return { port, emit: (e: FieldPortEvent) => emit(e) };
  }
  const AT = Date.UTC(2026, 9, 19, 2, 57);   // 11:57 JST

  it('🔴 消えない知らせ「内場で強制印刷・量り直し不要」＋戻された後に直した箇所。「わかった」で閉じる', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    act(() => emit({ kind: 'printed', workId: 'w-x', vehicleNo: '77', forced: true, unsent: 2, printedAt: AT }));
    const notice = screen.getByTestId('field-forced-printed');
    expect(notice.textContent).toContain('内場で強制印刷されました（11:57）。量り直しは不要です。');
    expect(screen.getByTestId('field-forced-unsent').textContent).toBe('⚠ 戻された後に直した 2 か所は伝票に入っていません。必要なら内場へ口頭で伝えてください。');
    fireEvent.click(screen.getByText('わかった'));
    expect(screen.queryByTestId('field-forced-printed')).toBeNull();
  });

  it('🔴「わかった」は port へ伝える（作り直した画面にもう出さないため・#960 Codex P1）', async () => {
    const { port, emit } = withEmit();
    const ackForced = vi.fn();
    port.ackForced = ackForced;
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    act(() => emit({ kind: 'printed', workId: 'w-y', vehicleNo: '78', forced: true, unsent: 0, printedAt: AT }));
    expect(ackForced).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('わかった'));
    expect(ackForced).toHaveBeenCalledWith('w-y');
  });

  it('直した箇所が無ければ注意の行は出さない。普通の印刷済みは知らせを出さない（6 秒の札のまま）', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    act(() => emit({ kind: 'printed', workId: 'w-n', vehicleNo: '88' }));
    expect(screen.queryByTestId('field-forced-printed')).toBeNull();
    act(() => emit({ kind: 'printed', workId: 'w-y', vehicleNo: '77', forced: true, unsent: 0, printedAt: AT }));
    expect(screen.getByTestId('field-forced-printed')).toBeTruthy();
    expect(screen.queryByTestId('field-forced-unsent')).toBeNull();
  });
});


describe('🔴 印刷で閉じたタブは「№N 印刷済み」の小札を残し、押せば履歴（大王 11-08 卡答・D 手袋版 f-printed）', () => {
  function withEmit() {
    const port = createFakeFieldPort('input');
    let emit: (e: FieldPortEvent) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { emit = l; return sub(l, o); };
    return { port, emit: (e: FieldPortEvent) => emit(e) };
  }
  const chips = () => screen.queryAllByTestId('field-printed-chip').map((b) => b.textContent);

  it('🔴 伝票番号があれば「№101500 印刷済み」がタブの並びに残り（タブは消える）、押すと履歴が開く', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = screen.getAllByTestId('field-tab').length;
    act(() => emit({ kind: 'printed', workId: 'w56', vehicleNo: '56', slipNo: 101500 }));
    expect(screen.getAllByTestId('field-tab')).toHaveLength(before - 1);
    expect(chips()).toEqual(['№101500 印刷済み']);
    const chip = screen.getByTestId('field-printed-chip');
    expect(chip.parentElement).toBe(screen.getByTestId('field-printed-slot')); // 予約枠の中だけに出る（111）
    fireEvent.click(chip);
    expect(screen.getByTestId('field-history-sheet')).toBeTruthy();
  });

  it('伝票番号が無い（旧い後端）は車番で「車番 56 印刷済み」。強制印刷の回も小札を残す', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    act(() => emit({ kind: 'printed', workId: 'w56', vehicleNo: '56' }));
    expect(chips()).toEqual(['車番 56 印刷済み']);
    act(() => emit({ kind: 'printed', workId: 'w0', vehicleNo: '0', forced: true, unsent: 0, printedAt: Date.now(), slipNo: 101501 }));
    expect(chips()).toEqual(['№101501 印刷済み']);
    expect(screen.getByTestId('field-forced-printed')).toBeTruthy(); // 強制印刷の知らせは今まで通り
  });

  it('残すのは最新の 1 枚。中国語の画面は中国語の字', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="zh" />);
    await screen.findByDisplayValue('120.0');
    act(() => emit({ kind: 'printed', workId: 'h1', vehicleNo: '812', slipNo: 101499 }));
    act(() => emit({ kind: 'printed', workId: 'w56', vehicleNo: '56', slipNo: 101500 }));
    expect(chips()).toEqual(['№101500 已打印']);
  });

  it('🔴 予約枠は印刷の前から在り、小札が出ても ＋ の前の並び（タブ）にも ＋ と枠の間にも何も差し込まない（裁定 111）', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const slot = screen.getByTestId('field-printed-slot');
    expect(slot.getAttribute('data-no-jump')).toBe('reserved');
    expect(slot.children).toHaveLength(0);
    const bar = slot.parentElement!;
    const order = () => Array.from(bar.children).map((el) => el.className.split(' ')[0]);
    const before = order();
    expect(before.indexOf('fm-printslot')).toBeGreaterThan(before.indexOf('fm-plus'));
    act(() => emit({ kind: 'printed', workId: 'w56', vehicleNo: '56', slipNo: 101500 }));
    expect(screen.getByTestId('field-printed-slot')).toBe(slot); // 同じ枠（作り直さない）
    expect(order()).toEqual(before);
    expect(bar.querySelector('.fm-tabscroll [data-testid="field-printed-chip"]')).toBeNull();
  });

  it('作廃・管理者の削除・事務所の終了では小札を残さない（印刷していない）', async () => {
    const { port, emit } = withEmit();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    act(() => emit({ kind: 'deleted', workId: 'w56', vehicleNo: '56' }));
    expect(chips()).toEqual([]);
  });
});

describe('🔴 通信が切れたら外場は手を止め、その車は内場へ（大王 10-19「断网了，外场就放弃了…让内场负责全单」）', () => {
  function withOnline() {
    const port = createFakeFieldPort('input');
    let setOnline: (o: boolean) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
    return { port, setOnline: (o: boolean) => act(() => setOnline(o)) };
  }

  it('切れたら欄・行の追加・新しい車は押せない。下の一行は「内場で伝票を作る・口頭で」（入力が残るとは言わない）', async () => {
    const { port, setOnline } = withOnline();
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    expect(gross.disabled).toBe(false);
    setOnline(false);
    expect(gross.disabled).toBe(true);
    expect((screen.getByTestId('field-next-row') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('新しい車') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('field-status-line').textContent).toBe('通信が切れています。この車は内場で伝票を作ります（口頭で伝えてください）');
    setOnline(true);
    expect(gross.disabled).toBe(false);
  });

  it('打ちかけの字は切れた時点で捨てる（送れない字を灰色の欄に残さない）', async () => {
    const { port, setOnline } = withOnline();
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    padType(gross, '999');
    expect(gross.value).toBe('999');
    setOnline(false);
    expect(gross.value).toBe('120.0');
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
  });

  it('新しく足した行の打ちかけも切れた時点で捨て、つながり直しても戻らない（#985 Codex P1）', async () => {
    const { port, setOnline } = withOnline();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = screen.getAllByTestId('field-row').filter((r) => r.querySelector('input')).length;
    fireEvent.click(screen.getByTestId('field-next-row'));
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    const rowsNow = screen.getAllByTestId('field-row').filter((r) => r.querySelector('input'));
    expect(rowsNow.length).toBe(before + 1);
    const gross = rowsNow[before].querySelector('input')!;
    padType(gross, '77');
    expect(screen.queryByDisplayValue('77')).not.toBeNull();
    setOnline(false);
    expect(screen.queryByDisplayValue('77')).toBeNull();
    setOnline(true);
    expect(screen.queryByDisplayValue('77')).toBeNull();
    expect(screen.getAllByTestId('field-row').filter((r) => r.querySelector('input')).length).toBe(before);
  });

  it('品名を待っている重量の行は、切れても灰色で残し、つながったら品名を選んで書ける（大王 10-24 問答卡「断线也留在平板」）', async () => {
    const { port, setOnline } = withOnline();
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const blankGross = screen.getAllByTestId('field-blank-gross')[0];
    fireEvent.pointerDown(blankGross); fireEvent.click(blankGross);
    const pad = within(screen.getByTestId('field-weight-pad'));
    for (const k of ['3', '3', '0']) fireEvent.click(pad.getByLabelText(`key ${k}`));
    fireEvent.click(screen.getByTestId('field-weight-done'));
    setOnline(false);
    const kept = screen.getByDisplayValue('330.0') as HTMLInputElement;
    expect(kept.disabled).toBe(true);
    setOnline(true);
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productName: 'アルミ缶', gross: '330' });
  });

  it('品名待ちの行でも、鍵盤で打っている途中に切れたらその字は捨てる（決定していない字は値ではない）', async () => {
    const { port, setOnline } = withOnline();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const before = screen.getAllByTestId('field-row').filter((r) => r.querySelector('input')).length;
    const blankGross = screen.getAllByTestId('field-blank-gross')[0];
    fireEvent.pointerDown(blankGross); fireEvent.click(blankGross);
    const pad = within(screen.getByTestId('field-weight-pad'));
    for (const k of ['4', '4']) fireEvent.click(pad.getByLabelText(`key ${k}`));
    setOnline(false);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(screen.queryByDisplayValue('44.0')).toBeNull();
    expect(screen.getAllByTestId('field-row').filter((r) => r.querySelector('input')).length).toBe(before);
  });

  it('切れたら開いていた書き込みの層（車番・品目）は閉じる。履歴は読むだけなので開いたまま（#985 Codex P1）', async () => {
    const { port, setOnline } = withOnline();
    const createWork = vi.spyOn(port, 'createWork');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByLabelText('新しい車'));
    for (const k of ['4', '4']) fireEvent.click(within(screen.getByTestId('field-numpad')).getByLabelText(k));
    setOnline(false);
    expect(screen.queryByTestId('field-numpad')).toBeNull();
    expect(createWork).not.toHaveBeenCalled();
    setOnline(true);
    fireEvent.click(screen.getByTestId('field-next-row'));
    expect(screen.queryByTestId('field-product-sheet')).not.toBeNull();
    setOnline(false);
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
  });

  // 手袋版 ⑦: 備考は ⋯ の面板で打つ。切れたら面板（書き込みの層）を閉じ、打ちかけを捨てる（#987 Codex P2 の約束を面板で守る）
  it('備考の打ちかけも切れた時点で捨て、つながり直しても戻らない（#987 Codex P2）', async () => {
    const { port, setOnline } = withOnline();
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const openPanel = () => { fireEvent.click(screen.getByTestId('field-menu')); fireEvent.click(screen.getByTestId('field-remark')); };
    openPanel();
    const input = () => screen.getByTestId('field-remark-input') as HTMLInputElement;
    const saved = input().value;
    fireEvent.change(input(), { target: { value: '奥にもう少し' } });
    expect(input().value).toBe('奥にもう少し');
    setOnline(false);
    expect(screen.queryByTestId('field-remark-input')).toBeNull();
    fireEvent.click(screen.getByTestId('field-menu'));
    expect((screen.getByTestId('field-remark') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('field-menu'));
    setOnline(true);
    openPanel();
    expect(input().value).toBe(saved);
  });

  it('切れた後は打ちかけの備考を書かない（面板は閉じ、決定の釦が残らない）', async () => {
    const { port, setOnline } = withOnline();
    const saveRemark = vi.spyOn(port, 'saveRemark');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-remark'));
    fireEvent.change(screen.getByTestId('field-remark-input'), { target: { value: '奥にもう少し' } });
    setOnline(false);
    expect(screen.queryByTestId('field-remark-input')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(saveRemark).not.toHaveBeenCalled();
  });
});

describe('打っている間に内場が別の欄を直したら、その値を戻さない（#983 Codex P1）', () => {
  it('外場は総重量だけ直した → 送るのは内場の新しい風袋の上に外場の総重量', async () => {
    const port = createFakeFieldPort('input');
    let push: (e: FieldPortEvent) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { push = l; return sub(l, o); };
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    padType(gross, '13');
    // 内場がその行の風袋を 5 に直した（ポーリングで届く）。外場はその後も打ち続ける
    const tabs = await port.openTabs();
    const office = tabs.map((t) => (t.key !== 'w1234' ? t : { ...t, rows: t.rows.map((r) => (r.key === 'a' ? { ...r, tare: '5' } : r)) }));
    act(() => push({ kind: 'tabs', tabs: office }));
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText('key 0'));
    padDone();
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(saveRow).toHaveBeenCalledTimes(1);
    expect(saveRow.mock.calls[0][1]).toMatchObject({ key: 'a', gross: '130', tare: '5' });
  });

  it('何も変えずに離れたら送らない', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    fireEvent.click(gross);
    padDone();
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(saveRow).not.toHaveBeenCalled();
  });
});

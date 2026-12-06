// @vitest-environment jsdom
//
// 大きい画面（D 草稿 ESrdoNMi7nfLrVL48CTj6S・大王 10-21 問答卡：品目 B・かな ①・主画面 (1)〜(6)）の描画テスト（偽ポート）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox, openDedField, rowText } from './fieldRows.testHelper';

afterEach(cleanup);

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(`key ${k}`));
/** 指で押す（pointerdown → click）。鍵盤の外の押下は pointerdown で取消になる */
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const firstRowInputs = () => Array.from(screen.getAllByTestId('field-row')[0].querySelectorAll('input[data-wcell]')) as HTMLInputElement[];
type Adj = 'tare' | 'dustRate' | 'deduction';
const DED_ID = { tare: 'tare', dustRate: 'dust', deduction: 'deduction' } as const;
const row0 = () => screen.getAllByTestId('field-row')[0];
/** 紙のメモ版（大王 11-12 問答卡「挪进键盘」）: 皮重・ダスト・重量引は重さの格→鍵盤の「引く」の札から打つ */
const openAdj = (f: Adj, row: Element = row0()) => openDedField(row, DED_ID[f]);
/** 行に出ている「引 −X kg」（何も引かなければ null） */
const note = (row: Element = row0()) => row.querySelector('[data-testid="field-ded-note"]')?.textContent ?? null;

describe('(1) 重量は画面の鍵盤で打つ', () => {
  it('ダストは重さの格→「引く」の札で開く。開いたまま明細の格を押すのも「鍵盤の外」: 取消して閉じるだけ（大王 10-23）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const rowB = () => screen.getAllByTestId('field-row')[1]; // 860kg・5%
    const before = note(rowB());
    openAdj('dustRate', rowB());
    expect(screen.getByTestId('field-dust-pct').getAttribute('aria-pressed')).toBe('true');
    key('7');
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('7');
    tap(rowB().querySelector('input[data-wcell]')!);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(note(rowB())).toBe(before);
  });

  it('欄は系統の鍵盤を出さない（readOnly・inputMode=none）。押すと品名の列の上に鍵盤、表は縮めない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    expect(gross.readOnly).toBe(true);
    expect(gross.inputMode).toBe('none');
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    fireEvent.click(gross);
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('120');
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('1 行目');
    // 明細は鍵盤の下に隠れるので、車番・何行目・品名を頭の 1 行に、欄を小字に（裁定 278〔仮番〕・D v2 場面 11）
    expect(pad().getByTestId('field-weight-pad-title').textContent).toBe('1234 ・ 1 行目　込銅（上）');
    expect(pad().getByTestId('field-weight-pad-sub').textContent).toBe('総重量');
    expect(screen.getByTestId('field-app').className).toContain('kpo');
    expect(screen.getAllByTestId('field-row').length).toBeGreaterThan(0);
  });

  it('最初の数字は置き換え、続きは足す。⌫ は 1 字・クリアは空', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    fireEvent.click(gross);
    key('9'); key('8'); key('.'); key('5');
    expect(gross.value).toBe('98.5');
    key('backspace');
    expect(gross.value).toBe('98.');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('クリア'));
    expect(gross.value).toBe('');
  });

  it('一格一事：「次へ」は無く「決定」だけ。押すと書いて閉じ、明細へ戻る（次の欄へは飛ばない）。次の欄は自分で押す', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(firstRowInputs()[0]);
    expect(screen.queryByTestId('field-weight-next')).toBeNull();
    expect(screen.getByTestId('field-weight-done').textContent).toBe('決定');
    key('1'); key('3'); key('0');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ key: 'a', gross: '130' });
    openAdj('tare'); // 皮重は自分で押す（重さの格→「引く」）
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
  });

  // 手袋版 ③（裁定 259〔仮番〕が 105 の鍵盤の部分を覆す）: 全画面の電卓の並び・「.5」は無い・総重量だけ「＋」
  it('鍵は電卓の並び（7 8 9 ⌫ / 4 5 6 ＋ / 1 2 3 / 0 .）・「.5」は無い。「.」で 12 → 12.5', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    fireEvent.click(gross);
    const labels = Array.from(screen.getByTestId('field-weight-pad').querySelectorAll('.kk button')).map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['key 7', 'key 8', 'key 9', 'key backspace', 'key 4', 'key 5', 'key 6', 'key plus', 'key 1', 'key 2', 'key 3', 'key 0', 'key .']);
    key('1'); key('2'); key('.'); key('5');
    expect(gross.value).toBe('12.5');
  });

  it('🔴 鍵盤の外を触ると取消：打った字を捨てて閉じ、送らず、押した釦も効かない（大王 10-23「啥事都没发生」）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    tap(gross);
    key('7');
    expect(gross.value).toBe('7');
    tap(screen.getByTestId('field-menu'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(gross.value).toBe('120.0');
    expect(screen.queryByTestId('field-menu-list')).toBeNull(); // 閉じるだけ。メニューは開かない
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(saveRow).not.toHaveBeenCalled();
    tap(screen.getByTestId('field-menu')); // 次の押下はふつうに効く
    expect(screen.getByTestId('field-menu-list')).toBeTruthy();
  });

  it('🔴 開いたまま別の重量欄を押すと、取消して閉じるだけ（新しい鍵盤は開かない・大王 10-23）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    tap(gross);
    key('9');
    const other = () => screen.getAllByTestId('field-row')[1].querySelector('input[data-wcell]')!;
    tap(other());
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(gross.value).toBe('120.0');
    tap(other()); // 次の押下ならすぐ開く（待たせない）
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('860');
    expect(saveRow).not.toHaveBeenCalled();
  });

  it('皮重を空にして完了したら 0 で送る（空のまま残さない）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(firstRowInputs()[0]);
    key('2');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    openAdj('tare');
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    openAdj('tare');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('クリア'));
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(3));
    expect(saveRow.mock.calls[2][1]).toMatchObject({ gross: '2', tare: '0' });
  });

  /** 保存は手で返す。総重量 2 を送って返し、皮重 5 を送って返さないところまで進める */
  async function tareSaving() {
    const port = createFakeFieldPort('input');
    const real = port.saveRow.bind(port);
    const gates: Array<() => void> = [];
    const saveRow = vi.spyOn(port, 'saveRow').mockImplementation((t, row) =>
      new Promise((res) => { gates.push(() => void real(t, row).then(res)); }));
    const release = async (i: number) => { await act(async () => { gates[i](); await new Promise((r) => setTimeout(r, 120)); }); };
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    tap(firstRowInputs()[0]);
    key('2');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(saveRow).toHaveBeenCalledTimes(1);
    await release(0);
    openAdj('tare');
    key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(saveRow).toHaveBeenCalledTimes(2);
    expect(note()).toBe('引 −5.0 kg'); // 返る前でも画面は 5
    return { saveRow, release };
  }

  it('🔴 前の「決定」の保存が返る前に直しても、直した値で送る（画面に出ている値と比べる・bigui 皮重の時好时坏の根）', async () => {
    const { saveRow, release } = await tareSaving();
    openAdj('tare');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('クリア'));
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(saveRow).toHaveBeenCalledTimes(3);
    expect(saveRow.mock.calls[2][1]).toMatchObject({ gross: '2', tare: '0' });
    await release(1);
    await release(2);
    expect(note()).toBeNull(); // 2 本目（5）が後から返っても、直した 0 が残る（何も引かなければ字を出さない）
  });

  it('🔴 保存が返る前に別の欄を直しても、送った値（皮重 5）を後端の古い値で戻さない', async () => {
    const { saveRow, release } = await tareSaving();
    tap(firstRowInputs()[0]);
    key('3');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(saveRow).toHaveBeenCalledTimes(3);
    expect(saveRow.mock.calls[2][1]).toMatchObject({ gross: '3', tare: '5' });
    await release(1);
    await release(2);
    expect(firstRowInputs()[0].value).toBe('3.0');
    expect(note()).toBe('引 −5.0 kg');
  });

  // 手袋版（裁定 259〔仮番〕「押せば次の段へ自動」）: 10-23「選んだだけでは開かない」を改めた
  it('品目を選んで足した行は、そのまま総重量の鍵盤が開く（外を押せば品名だけの行に戻る）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-next-row'));
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('総重量');
    expect(screen.getAllByTestId('field-row')[3].textContent).toContain('アルミ缶');
    tap(screen.getByTestId('field-menu'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(screen.getAllByTestId('field-row')[3].textContent).toContain('アルミ缶');
  });

  it('🔴 足したばかりの行（まだ送っていない行）でも、外を押せば打った総重量を捨てて空へ戻し、送らない（#1053 A 査読）', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-next-row'));
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    const calls = saveRow.mock.calls.length;
    const newGross = () => screen.getAllByTestId('field-row')[3].querySelectorAll('input[data-wcell]')[0] as HTMLInputElement;
    expect(newGross().value).toBe('');
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy(); // 選んだらそのまま総重量の鍵盤（手袋版）
    key('1'); key('2');
    expect(newGross().value).toBe('12');
    tap(screen.getByTestId('field-menu'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(newGross().value).toBe('');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(saveRow.mock.calls.length).toBe(calls);
  });

  it('ダストは ％／kg を切り替えて打てる。kg で打つと率へ直して送り、明細は「→ kg」だけ見せる', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('860.0');
    const rowB = () => screen.getAllByTestId('field-row')[1];
    openAdj('dustRate', rowB()); // 860kg・5%
    expect(screen.getByTestId('field-dust-pct').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('field-dust-kg'));
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('43'); // 切り替えても引く kg は同じ（860 × 5%）
    key('3'); key('0');
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('30');
    expect(rowText(rowB())).not.toContain('%');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ key: 'b', dustRate: '3.4884' });
    expect(note(rowB())).toBe('引 −30.0 kg'); // 閉じた後も kg だけ見せる（率は出さない）
    expect(rowText(rowB())).not.toContain('%');
    openAdj('dustRate', rowB());
    expect(screen.getByTestId('field-dust-kg').getAttribute('aria-pressed')).toBe('true'); // 開き直すと kg のまま
  });

  it('総重量が無い行のダストを kg で打とうとすると数字は押せず「総重量を先に入れてください」。決定は押せる（変えない）・％ へ戻せば打てる', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    // 総重量の無い行＝品目だけ選んで足した行
    fireEvent.click(screen.getByTestId('field-next-row'));
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    const newRow = () => screen.getAllByTestId('field-row')[3];
    tap(screen.getByTestId('field-menu')); // 選んだら開いた総重量の鍵盤（手袋版）を外で閉じる
    openAdj('dustRate', newRow());
    fireEvent.click(screen.getByTestId('field-dust-kg'));
    expect(screen.getByTestId('field-weight-blocked').textContent).toBe('総重量を先に入れてください');
    expect((pad().getByLabelText('key 3') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('field-weight-done') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('field-dust-pct'));
    expect((screen.getByTestId('field-weight-blocked') as HTMLElement).hidden).toBe(true); // 全画面: 理由の枠は在るまま隠す（111）
    key('3');
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('3');
  });

  // 手袋版 ③: 鍵盤は全画面（表を覆う）。品名の列の実寸に合わせて浮かせるのはやめた
  it('鍵盤は全画面で開き、列の実寸で置かない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    tap(await screen.findByDisplayValue('120.0'));
    const el = screen.getByTestId('field-weight-pad') as HTMLElement;
    expect(el.getAttribute('data-full')).toBe('1');
    expect(el.style.left).toBe('');
    expect(el.style.width).toBe('');
  });
});

describe('品目選び：首頁はいつもの 12 枡（この車 ≤6＋全店）・「全部の品目」で 11 の大分類・検索欄なし（裁定 162〔仮番〕を手袋版 ① が改める）', () => {
  const openRowB = async (port = createFakeFieldPort('input')) => {
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getAllByTestId('field-row')[1].querySelector('button.pn')!); // 鉄くず（H2）の行（車番 1234）
    return port;
  };

  it('首頁: 検索欄なし・大分類は PC の商品管理の順（その他なし・品の無いタイヤは出ない・大王 11-01）・いまの品目の分類は青枠・頭は「2 行目　いま 鉄くず（H2）」', async () => {
    await openRowB();
    const sheet = screen.getByTestId('field-product-sheet');
    expect(sheet.querySelector('input')).toBeNull();
    const cats = within(catsBox()).getAllByTestId('field-cat');
    expect(cats.map((c) => c.querySelector('b')!.textContent)).toEqual(['鉄類', '銅類', 'アルミ', '線類', '真鍮類', '砲金類', 'ステンレス', 'モーター', 'バッテリー', 'パイプ管類', '雑品類']);
    expect(cats.filter((c) => c.className.includes('on')).map((c) => c.querySelector('b')!.textContent)).toEqual(['鉄類']);
    expect(cats.some((c) => c.hasAttribute('disabled'))).toBe(false); // 品の無い分類（タイヤ）は枡ごと出さない
    expect(screen.getByTestId('field-pick-row').textContent).toBe('1234 ・ 2 行目　いま 鉄くず（H2）'); // 大分類の中では見出しが分類名に替わるので車番はこの行に（裁定 278〔仮番〕）
  });

  it('首頁: 12 枡は読む前から場所を取り、この車の品目（「この車」札）→ 全店で補って 12。押せば一度で決まり明細へ', async () => {
    await openRowB();
    expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('loading');
    await waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('vehicle'));
    const tiles = screen.getAllByTestId('field-usual-tile');
    // 手袋版 ③（新裁定 ①・大王 11-10 Q1）: この車（≤6・「この車」札）→ 全店で 12 まで補う。回数・順位の小字は出さない
    expect(tiles.map((t) => t.textContent)).toEqual([
      'この車込銅（上）', 'この車鉄くず（H2）', 'この車雑線（被覆線）', 'この車アルミ缶',
      '新断', 'ピカ線', '雑品（家電）', 'ヘビー（HS）', '並銅', 'アルミサッシ', 'SUS304', 'ステンレス',
    ]);
    expect(tiles[1].className).toContain('on');
    fireEvent.click(tiles[4]);
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull(); // 鍵盤は開かない（10-23）
    expect(screen.getAllByTestId('field-row')[1].textContent).toContain('新断');
  });

  it('大分類を押すと一覧: 左に首頁と同じ 11 分類（いまの分類は選択中）・この車の品目が先で 🚚 N回・いまの行の品目は「いまの行」・戻れる', async () => {
    await openRowB();
    await waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('vehicle'));
    fireEvent.click(within(catsBox()).getByText('銅類'));
    const list = screen.getByTestId('field-pick-list');
    expect(within(list).getAllByRole('tab')).toHaveLength(11);
    expect(within(list).getByRole('tab', { selected: true }).textContent).toBe('銅類');
    expect(screen.getAllByTestId('field-pick-item').map((b) => b.textContent)).toEqual(['込銅（上）🚚 5回', 'ピカ線', '並銅', '銅込（下）']);
    expect((list.querySelector('.items') as HTMLElement).style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))');
    fireEvent.click(within(list).getByRole('tab', { name: '鉄類' }));
    expect(within(screen.getByTestId('field-pick-list')).getByText('鉄くず（H2）').closest('button')!.textContent).toContain('いまの行');
    fireEvent.click(screen.getByTestId('field-pick-back'));
    expect(screen.getByTestId('field-cats')).toBeTruthy();
    fireEvent.click(within(catsBox()).getByText('鉄類'));
    fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('新断'));
    expect(screen.queryByTestId('field-product-sheet')).toBeNull();
    expect(screen.getAllByTestId('field-row')[1].textContent).toContain('新断');
  });

  it('🔴 本番の主档の分類（大王 11-01）: PC の名前・並びのまま 13 枡（5×3）・真鍮・砲金に 3 品・本 だけのタイヤは出ない・雑品類に他の品目が混ざらない', async () => {
    const port = createFakeFieldPort('input');
    const base = await port.catalog();
    const extra = (id: string, name: string, category: string, unit = 'kg') => ({ id, name, category, unit, defaultDustRate: '0', defaultDeduction: null });
    vi.spyOn(port, 'catalog').mockResolvedValue([
      ...base.map((p) => (p.category === '真鍮類' || p.category === '砲金類' ? { ...p, category: '真鍮・砲金' } : p)),
      extra('101', '特選ピカ線', '★お気に入り'), extra('102', '鍋', '雑貨類'), extra('103', 'フライパン', '雑貨類'), extra('104', '仕分け前', '未分類'),
      ...['105', '106', '107', '108'].map((id) => extra(id, `タイヤ${id}`, 'タイヤ', '本')),
    ]);
    const master = ['★お気に入り', '鉄類', '銅類', 'アルミ', '線類', '真鍮・砲金', 'ステンレス', 'モーター', 'バッテリー', 'パイプ管類', '雑品類', '雑貨類', 'タイヤ', '未分類'];
    vi.spyOn(port, 'productCategories').mockResolvedValue({ ok: true, categories: master.map((name) => ({ name, color: name === '★お気に入り' ? '#b45309' : '' })) });
    await openRowB(port);
    const box = catsBox();
    const cats = within(box).getAllByTestId('field-cat');
    expect(cats.map((c) => `${c.querySelector('b')!.textContent}:${c.querySelector('.n')!.textContent}`)).toEqual([
      '★お気に入り:1 品', '鉄類:5 品', '銅類:4 品', 'アルミ:4 品', '線類:2 品', '真鍮・砲金:3 品', 'ステンレス:2 品',
      'モーター:1 品', 'バッテリー:1 品', 'パイプ管類:1 品', '雑品類:3 品', '雑貨類:2 品', '未分類:1 品',
    ]);
    expect(cats.some((c) => c.hasAttribute('disabled'))).toBe(false);
    expect(box.style.gridTemplateColumns).toBe('repeat(5, minmax(0, 1fr))');
    expect(box.dataset.cols).toBe('5'); // 5 列は名前を 24px に詰める（field.css）
    expect(box.style.gridTemplateRows).toBe('repeat(3, minmax(0, 1fr))');
    expect((cats[0].querySelector('i') as HTMLElement).style.background).toBe('rgb(180, 83, 9)'); // PC の色
    fireEvent.click(within(box).getByText('雑品類'));
    expect(screen.getAllByTestId('field-pick-item').map((b) => b.textContent)).toEqual(['雑品（家電）', 'エアコン室外機', '基板']);
    expect(within(screen.getByTestId('field-pick-list')).getAllByRole('tab')).toHaveLength(13);
  });

  it('🔴 いつもの の答えが一覧を開いた後に来ても、開いている一覧の並びは変えない（押そうとした所の品目を入れ替えない・裁定 111・#1249 Codex P2）', async () => {
    const port = createFakeFieldPort('input');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // この車は並銅を 3 回（主档では 3 番目）—— 答えが来れば一覧の先頭へ来る品目
    vi.spyOn(port, 'usualProducts').mockImplementation(async (no) => { await gate; return { ok: true, number: no, vehicle: [{ productId: '9', count: 3 }], shop: [] }; });
    await openRowB(port);
    expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('loading');
    fireEvent.click(within(catsBox()).getByText('銅類'));
    const before = screen.getAllByTestId('field-pick-item').map((b) => b.textContent);
    expect(before).toEqual(['込銅（上）', 'ピカ線', '並銅', '銅込（下）']);
    release();
    await act(async () => { await gate; await Promise.resolve(); await Promise.resolve(); });
    expect(port.usualProducts).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('field-pick-item').map((b) => b.textContent)).toEqual(before);
    fireEvent.click(screen.getByTestId('field-pick-back'));
    fireEvent.click(screen.getByTestId('field-pick-home')); // 分類の層 →「いつもの品目へ」で首頁
    await waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('vehicle'));
    fireEvent.click(within(catsBox()).getByText('銅類'));
    expect(screen.getAllByTestId('field-pick-item').map((b) => b.textContent)).toEqual(['並銅🚚 3回', '込銅（上）', 'ピカ線', '銅込（下）']); // 次に開いた時に効く
  });

  it('いつもの を読めない（通信失敗）: 帯に一言・下の 12 分類はそのまま使える（営業を止めない）', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'usualProducts').mockResolvedValue({ ok: false, status: 500 });
    await openRowB(port);
    await waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('failed'));
    expect(screen.getByTestId('field-usual').textContent).toContain('いつもの品目を読めません');
    fireEvent.click(within(catsBox()).getByText('アルミ'));
    fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    expect(screen.getAllByTestId('field-row')[1].textContent).toContain('アルミ缶');
  });

  it('同じ車で開き直しても 5 分は聞き直さない・車番 1234 で聞く', async () => {
    const port = createFakeFieldPort('input');
    const ask = vi.spyOn(port, 'usualProducts');
    await openRowB(port);
    await waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('vehicle'));
    fireEvent.click(screen.getByTestId('field-pick-close'));
    fireEvent.click(screen.getAllByTestId('field-row')[0].querySelector('button.pn')!);
    await waitFor(() => expect(screen.getByTestId('field-usual').getAttribute('data-kind')).toBe('vehicle'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toBe('1234');
  });
});

describe('車牌：地名は地方から・分類番号は右に常駐の鍵盤・かなは五十音表', () => {
  const openPlate = async () => {
    render(<FieldPage port={createFakeFieldPort('new')} initialLang="ja" />);
    await screen.findAllByTestId('field-tab');
    fireEvent.click(document.querySelector('button.fm-platebtn')!);
    // 既に車牌が入っている車でも ① 地名 から始め直せる
    fireEvent.click(within(screen.getByTestId('field-plate-sheet')).getByText(/^①/));
  };

  it('地名：左に よく使う＋13 地方、地方を押すと右が替わる。地名を押すと分類番号へ', async () => {
    await openPlate();
    const rg = within(screen.getByTestId('field-region'));
    const areas = screen.getByTestId('field-region').querySelectorAll('.fm-areas button');
    expect(areas).toHaveLength(14);
    expect(areas[0].textContent).toBe('よく使う');
    expect(rg.getByText('姫路')).toBeTruthy();
    fireEvent.click(rg.getByText('北海道'));
    expect(rg.queryByText('姫路')).toBeNull();
    fireEvent.click(rg.getByText('札幌'));
    expect(screen.queryByTestId('field-region')).toBeNull();
    expect(screen.getByTestId('field-class-pad')).toBeTruthy();
  });

  it('分類番号：鍵盤は最初から右に出ている（「その他」は無い）・3 桁打てば決定を押さずにかなへ', async () => {
    await openPlate();
    fireEvent.click(within(screen.getByTestId('field-region')).getByText('姫路'));
    expect(screen.queryByText(/その他/)).toBeNull();
    const op = within(screen.getByTestId('field-class-pad'));
    const btn = (k: string) => op.getByLabelText(`class ${k}`) as HTMLButtonElement;
    expect(btn('A').disabled).toBe(true); // 先頭は数字
    fireEvent.click(btn('3'));
    expect(btn('A').disabled).toBe(false);
    fireEvent.click(btn('A'));
    expect(screen.queryByTestId('field-kana')).toBeNull(); // 2 桁ではまだ
    fireEvent.click(btn('5'));
    expect(screen.getByTestId('field-kana')).toBeTruthy();
    expect(screen.getByTestId('field-plate-sheet').textContent).toContain('3A5');
  });

  it('分類番号：1〜2 桁は「決定」で・1 字消すで直せる', async () => {
    await openPlate();
    fireEvent.click(within(screen.getByTestId('field-region')).getByText('姫路'));
    const op = within(screen.getByTestId('field-class-pad'));
    expect((op.getByText('決定') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(op.getByLabelText('class 7'));
    fireEvent.click(op.getByLabelText('class 8'));
    fireEvent.click(op.getByText(/1 字消す/));
    fireEvent.click(op.getByLabelText('class 9'));
    fireEvent.click(op.getByText('決定'));
    expect(screen.getByTestId('field-kana')).toBeTruthy();
    expect(screen.getByTestId('field-plate-sheet').textContent).toContain('79');
  });

  it('かな：10 列×5 段＝50 枡。使わない字は空の枡、段の見出しは無い', async () => {
    await openPlate();
    fireEvent.click(within(screen.getByTestId('field-region')).getByText('姫路'));
    fireEvent.click(within(screen.getByTestId('field-plate-sheet')).getByText('400'));
    const kana = screen.getByTestId('field-kana');
    expect(kana.children).toHaveLength(50);
    expect(kana.querySelectorAll('span')).toHaveLength(8); // 車牌に使わない お・し・へ＋や行 2・わ行 3 の空き
    expect(kana.children[0].textContent).toBe('あ');
    expect(kana.children[5].textContent).toBe('か');
    expect(within(kana).queryByText('あ行')).toBeNull();
  });
});

describe('(3) 車番は画面いっぱいの鍵盤', () => {
  it('キャンセルで閉じ、車は作らない', async () => {
    const port = createFakeFieldPort('input');
    const createWork = vi.spyOn(port, 'createWork');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findAllByTestId('field-tab');
    fireEvent.click(screen.getByLabelText('新しい車'));
    const np = within(screen.getByTestId('field-numpad'));
    fireEvent.click(np.getByLabelText('7'));
    expect(np.getByTestId('field-numpad-value').textContent).toBe('7');
    fireEvent.click(np.getByText('キャンセル'));
    expect(screen.queryByTestId('field-numpad')).toBeNull();
    expect(createWork).not.toHaveBeenCalled();
  });
});

describe('(5)(6) 状態の札・切れたら赤い帯・言語は 1 つの釦', () => {
  it('切れたら整幅の赤い帯に全文、札は短く、右上は赤い「オフライン」', async () => {
    const port = createFakeFieldPort('input');
    let setOnline: (o: boolean) => void = () => undefined;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => setOnline(false));
    expect(screen.getByRole('alert').textContent).toContain('通信が切れています');
    // 下の札は空けたまま（説明は赤い帯だけ）・押せるのは青い「結果を確認」1 つ（外場改動清单 第 10 条）
    expect(screen.getByTestId('field-status-pill').textContent).toBe('');
    expect(screen.getByTestId('field-status-pill').className).toContain('fm-hide');
    expect(screen.getByTestId('field-check-result').className).toContain(' p');
    expect(screen.queryByTestId('field-send')).toBeNull();
    expect(document.querySelectorAll('.fm-btns button')).toHaveLength(1);
    expect(screen.getByTestId('field-online').className).toContain('off');
  });

  it('言語は「🌐 日」1 つ（紙のメモ版・大王 11-12「A 缩小留原位」）。開いて選ぶと替わって閉じる', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.getByTestId('field-lang').textContent).toContain('日');
    fireEvent.click(screen.getByTestId('field-lang'));
    const list = within(screen.getByTestId('field-lang-list'));
    expect(list.getAllByRole('menuitemradio').map((b) => b.textContent?.replace('✓', '').trim())).toEqual(['日本語', '中文', 'English', 'Tiếng Việt']);
    fireEvent.click(list.getByText('中文'));
    expect(screen.queryByTestId('field-lang-list')).toBeNull();
    expect(screen.getByTestId('field-lang').textContent).toContain('中');
  });
});

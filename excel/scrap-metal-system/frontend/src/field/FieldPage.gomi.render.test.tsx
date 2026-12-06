// @vitest-environment jsdom
//
// 外場ゴミ 案 1（D 草稿 3DUeBkSRfLW89pU7cvmnpo・2.0 10-31）: 「＋ ゴミ」はいつも同じ場所（備考の左・裁定 111）／
// ゴミの行は最下段・品名は固定「ゴミ 紙に出ない」・鍵盤の見出し「ゴミ・総重量」・鍵盤の「引く」でダスト・重量引は押せない（紙のメモ版 11-12）／
// 重量の合計・品目の数に入れない／皮重が総重量以上は書かない（書いてあった行は元へ戻して理由を言う）
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { openDedField } from './fieldRows.testHelper';

afterEach(cleanup);

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(`key ${k}`));
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
const done = () => fireEvent.click(screen.getByTestId('field-weight-done'));
const bodyRows = () => Array.from(document.querySelectorAll('.fm-table tbody tr'));
const gomiRow = () => screen.getByTestId('field-gomi-row');
/** 紙のメモ版: 皮重は行の重さを押して鍵盤の「引く」から */
const openTare = (row: Element) => openDedField(row, 'tare');
const padValue = () => screen.getByTestId('field-weight-pad-value').textContent?.trim();
const noteText = () => gomiRow().querySelector('[data-testid="field-ded-note"]')?.textContent ?? null;

describe('外場ゴミ', () => {
  // 手袋版（⑦・下の帯）: 車の行の右端は「＋ ゴミ」だけ。備考は ⋯ の中、「＋ 次の品目」は下の帯の左
  it('「＋ ゴミ」は車の行の右端にいつもある（来場の無い空の札でも）', async () => {
    const port = createFakeFieldPort('input');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    // v2: 車の段の右端の格（＋ゴミだけ・裁定 278〔仮番〕）
    const btns = Array.from(document.querySelectorAll('.fm-veh > [data-vcell="gomi"] > button')).map((b) => b.className);
    expect(btns).toEqual(['fm-gomib']);
    expect(document.querySelector('.fm-veh')!.lastElementChild!.getAttribute('data-vcell')).toBe('gomi');
    expect(screen.getByTestId('field-add-gomi').textContent).toBe('＋ ゴミ');
    cleanup();
    render(<FieldPage port={createFakeFieldPort('new')} initialLang="ja" />);
    expect(await screen.findByTestId('field-add-gomi')).toBeTruthy();
  });

  // 合計 kg・品目数は画面から外した（手袋版 ⑥）ので「変わらない」は状態の一行に kg が出ないことで見る
  it('押すと最下段にゴミの行・鍵盤は「ゴミ・総重量」・「決定」で gomi として書く・合計 kg は出さない', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(document.querySelector('.fm-sum')).toBeNull();
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    expect(pad().getByText(/ゴミ・総重量/)).toBeTruthy();
    key('3'); key('0');
    done();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    const written = saveRow.mock.calls[0][1];
    expect(written).toMatchObject({ productId: 'gomi', dustRate: '0', deduction: '0' });
    expect(Number(written.gross)).toBe(30);
    await waitFor(() => expect((screen.getByTestId('field-gomi-row').querySelector('input') as HTMLInputElement).value).toBe('30.0'));
    const rs = bodyRows();
    expect(rs[rs.length - 1].getAttribute('data-testid')).toBe('field-gomi-row');
    expect(screen.getByTestId('field-gomi-row').textContent).toContain('紙に出ない');
    expect(screen.getByTestId('field-status-line').textContent).not.toMatch(/kg/);
  });

  it('ゴミの行は皮重だけ打てる（鍵盤の「引く」でダスト・重量引は押せない・紙のメモ版 11-12）', async () => {
    const port = createFakeFieldPort('input');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    key('3'); key('0');
    done();
    await screen.findByTestId('field-gomi-row');
    // 書けた返事で行のキーが変わり行が作り直される（11-11 偶発の赤の正体）—— 握った行を使い回さず、押す直前に取り直す
    openTare(gomiRow());
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
    expect((screen.getByTestId('field-pad-ded-tare') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('field-pad-ded-dust') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('field-pad-ded-deduction') as HTMLButtonElement).disabled).toBe(true);
  });

  // 11-11 偶発の赤から見つけた: 書いている途中（後端の返事の前）に皮重を開くと、返事で行のキーが変わって鍵盤が閉じ、打った字が消えていた
  it('🔴 書いている最中に皮重を開いて打っても、書けて行のキーが変わった後も鍵盤はその行のまま・打った字も残り・「決定」で同じ行に書く', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    key('3'); key('0');
    done();
    expect(saveRow).toHaveBeenCalledTimes(1);
    openTare(gomiRow()); // 返事の前
    key('5');
    await saveRow.mock.results[0].value; // 返事が来て行のキーが変わる
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
    expect(padValue()).toBe('5');
    done();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    expect(saveRow.mock.calls[1][1]).toMatchObject({ readingId: expect.any(String) });
    expect(Number(saveRow.mock.calls[1][1].tare)).toBe(5);
    await saveRow.mock.results[1].value;
    await waitFor(() => expect(noteText()).toBe('引 −5.0 kg'));
    expect(screen.queryAllByTestId('field-gomi-row')).toHaveLength(1);
  });

  // 11-12 偶発の赤（全套で CPU が詰まった時だけ・columns／gomi の「皮重は打てる」・main でも 15 回に 1 回）の正体:
  // 書けた返事で状態は替わったが画面はまだ描き直す前（実測 3ms）—— その間に押すと、画面に残っていた旧いキーの行で鍵盤が開き、
  // 次の描画で行が見つからず閉じていた。実機では「決定」の直後に皮重を押すと一度目が効かない
  it('🔴 書けた返事の直後・画面を描き直す前に皮重を押しても、鍵盤は書けた行で開き、打った字はその行に書く', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    key('3'); key('0');
    done();
    const stale = gomiRow().querySelector('input[data-wcell]')!;
    await saveRow.mock.results[0].value;
    for (let i = 0; i < 20; i++) await Promise.resolve(); // 返事の続き（状態の差し替え）は済み・描き直し（macrotask）はまだ
    expect(stale.isConnected).toBe(true); // 押すのは描き直す前の画面
    tap(stale);
    fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
    key('5');
    done();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    expect(saveRow.mock.calls[1][1]).toMatchObject({ readingId: expect.any(String) });
    expect(Number(saveRow.mock.calls[1][1].tare)).toBe(5);
    expect(screen.queryAllByTestId('field-gomi-row')).toHaveLength(1);
  });

  it('🔴 書いている最中に皮重を開き、書けた後に外を押して取り消しても、書けた行は消えず後端へも書かない', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    key('3'); key('0');
    done();
    openTare(gomiRow());
    key('5');
    await saveRow.mock.results[0].value;
    await new Promise((r) => setTimeout(r, 0));
    tap(document.body); // 鍵盤の外
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(screen.queryAllByTestId('field-gomi-row')).toHaveLength(1);
    expect((screen.getByTestId('field-gomi-row').querySelector('input') as HTMLInputElement).value).toBe('30.0');
    expect(noteText()).toBeNull(); // 皮重 5 は残らない
    expect(saveRow).toHaveBeenCalledTimes(1);
  });

  // Codex #1563: 後端は順に書くので、2 つ目の返事には 1 つ目の行も載っている。同じ総重量でも、2 つ目の行で打った字は 2 つ目の行へ
  it('🔴 同じ総重量の新しい行を続けて 2 つ書き、2 つ目の返事の前にその皮重を打っても、1 つ目の行へは書かない', async () => {
    const base = createFakeFieldPort('input');
    let last: Parameters<typeof base.saveRow>[0] | null = null;
    let chain: Promise<unknown> = Promise.resolve();
    const made = new Map<string, string>();
    const port = {
      ...base,
      // 本物の port と同じく順に書き、前の返事を土台にする（画面が渡す来場は古いことがある）
      saveRow: vi.fn((t: Parameters<typeof base.saveRow>[0], row: Parameters<typeof base.saveRow>[1]) => {
        const p = chain.then(async () => {
          const on = last && last.key === t.key ? { ...t, rows: [...last.rows, ...t.rows.filter((r) => !last!.rows.some((x) => x.key === r.key))] } : t;
          const saved = await base.saveRow(on, row);
          if (!row.readingId) { const n = saved.rows.find((r) => !on.rows.some((x) => x.key === r.key)); if (n?.readingId) made.set(row.key, n.readingId); }
          last = saved;
          return saved;
        });
        chain = p.catch(() => {});
        return p;
      }),
      attemptOf: (_t: unknown, row: { key: string }) => made.get(row.key) ?? null,
    };
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    key('3'); key('0'); done();
    fireEvent.click(screen.getByTestId('field-add-gomi')); // 1 つ目の返事の前に 2 つ目
    key('3'); key('0'); done();
    expect(port.saveRow).toHaveBeenCalledTimes(2);
    const second = () => screen.getAllByTestId('field-gomi-row').at(-1)!;
    openTare(second()); // 2 つ目の返事の前
    key('5');
    const firstKey = (await port.saveRow.mock.results[0].value).rows.at(-1)!.readingId;
    await port.saveRow.mock.results[1].value;
    await new Promise((r) => setTimeout(r, 0));
    done();
    await waitFor(() => expect(port.saveRow).toHaveBeenCalledTimes(3));
    const third = port.saveRow.mock.calls[2][1];
    expect(Number(third.tare)).toBe(5);
    expect(third.readingId).not.toBe(firstKey);
  });

  it('総重量を打たずに外を押せばゴミの行は残らない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    expect(screen.getByTestId('field-gomi-row')).toBeTruthy();
    done();
    expect(screen.queryByTestId('field-gomi-row')).toBeNull();
  });

  it('書いてあったゴミの行を皮重≧総重量に直すと、打っている間は赤字・「決定」で書かずに元へ戻して理由を言う', async () => {
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    key('3'); key('0');
    done();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    await saveRow.mock.results[0].value; // 書けて後端の行になってから直す
    await waitFor(() => expect(screen.getByTestId('field-gomi-row')).toBeTruthy());
    openTare(gomiRow());
    key('4'); key('0');
    expect(screen.getByTestId('field-gomi-blocked').textContent).toBe('皮重が総重量以上・送りません');
    done();
    expect(await screen.findByText('ゴミ：皮重が総重量以上です（この行は送りません）')).toBeTruthy();
    expect(saveRow).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('field-gomi-blocked')).toBeNull();
  });
});

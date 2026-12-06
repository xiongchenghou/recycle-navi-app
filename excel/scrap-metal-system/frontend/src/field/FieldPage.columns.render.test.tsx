// @vitest-environment jsdom
//
// 外場の明細を 3 列へ戻す（大王 11-07 問答卡「照这版做」・草稿 5VzsJeSzRY3JqpDN3tJqqi・163 の「調整」1 格を覆す）。
// 紙のメモ版（11-12）で 3 列（皮重・ダスト・重量引）は重量鍵盤の「引く」の 3 枚へ。「決定」で行を書く・外を押せば取消は 10-23 のまま。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { openDedField } from './fieldRows.testHelper';

afterEach(cleanup);

const key = (k: string) => fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText(`key ${k}`));
const row0 = () => screen.getAllByTestId('field-row')[0];
// 紙のメモ版（11-12）: 皮重・ダスト・重量引は行の重さを押して鍵盤の「引く」の札から。行には合計「引 −X kg」だけ出る
const note = () => row0().querySelector('[data-testid="field-ded-note"]')?.textContent ?? null;
const padValue = () => screen.getByTestId('field-weight-pad-value').textContent?.trim();
const done = () => fireEvent.click(screen.getByTestId('field-weight-done'));

async function start() {
  const port = createFakeFieldPort('input');
  const saveRow = vi.spyOn(port, 'saveRow');
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findByDisplayValue('120.0');
  return { port, saveRow };
}

describe('明細の列', () => {
  // 手袋版 ⑤（11-10）で 8 列を「品名｜総重量｜▸ 引く｜✕＋子行」にし、紙のメモ版（大王 11-12 問答卡「挪进键盘」）で子行も「▸ 引く」も鍵盤へ移した:
  // 行は 品名｜重さ｜✕ の 3 格。皮重・ダスト・重量引の 3 つ（裁定 230 の「3 列」）は鍵盤の「引く」の 3 枚で守る。見出しの行・正味の列は無い。
  it('🔴 行は 品名・重さ・✕ の 3 格。「調整」・正味・見出し・子行は無い', async () => {
    await start();
    expect(document.querySelector('.fm-table thead')).toBeNull();
    expect(document.querySelectorAll('.fm-table colgroup col')).toHaveLength(3);
    const main = Array.from(row0().children);
    expect(main).toHaveLength(3);
    expect(main.map((td) => (td as HTMLTableCellElement).colSpan)).toEqual([1, 1, 1]);
    expect(main[1].querySelector('[data-testid="field-cell-gross"]')).not.toBeNull();
    expect(main[2].querySelector('[data-testid="field-row-x"]')).not.toBeNull();
    expect(document.querySelector('.fm-table tr.fm-sub')).toBeNull();
    expect(document.body.textContent).not.toContain('調整');
    expect(document.body.textContent).not.toContain('正味重量');
    // 空行も同じ形（品名・重さ・空の ✕ の席）
    const blank = document.querySelector('.fm-table tr.e')!;
    expect(blank.children).toHaveLength(3);
    expect(blank.querySelector('[data-testid="field-blank-gross"]')).not.toBeNull();
  });
  it('🔴 引く物が 0 なら何も書かない（「引 −0.0」も出さない）', async () => {
    await start();
    expect(note()).toBeNull();
  });
});

describe('鍵盤の「引く」', () => {
  it('🔴 引くの皮重で打って「決定」→ その行を 1 回だけ書く', async () => {
    const { saveRow } = await start();
    openDedField(row0(), 'tare');
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
    key('2');
    done();
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ tare: '2', gross: '120' });
    expect(note()).toBe('引 −2.0 kg');
  });
  it('外を押せば開く前に戻し、送らない', async () => {
    const { saveRow } = await start();
    openDedField(row0(), 'deduction');
    key('3');
    fireEvent.pointerDown(screen.getByTestId('field-app'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(note()).toBeNull();
    expect(saveRow).not.toHaveBeenCalled();
  });
  it('🔴 ダスト: 率（%）でも kg でも打てる。行には引いた kg の合計', async () => {
    await start();
    openDedField(row0(), 'dust');
    expect(screen.getByTestId('field-dust-pct')).toBeTruthy();
    key('5');
    done();
    await waitFor(() => expect(note()).toBe('引 −6.0 kg')); // 120 × 5%

    openDedField(row0(), 'dust');
    fireEvent.click(screen.getByTestId('field-dust-kg'));
    key('7'); // 割り切れない率＝kg で打った印（isKgDustRate）。7 ÷ 120 = 5.83…%
    expect(padValue()).toBe('7');
    done();
    await waitFor(() => expect(note()).toBe('引 −7.0 kg'));
  });
});

describe('ゴミの行', () => {
  it('🔴 鍵盤の「引く」でダストと重量引は押せない。皮重は打てる', async () => {
    await start();
    fireEvent.click(screen.getByTestId('field-add-gomi'));
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText('key 5'));
    done();
    await screen.findByTestId('field-gomi-row');
    // 書けた返事で行のキーが変わり行が作り直される（11-11 偶発の赤の正体）—— 握った行を使い回さず、押す直前に取り直す
    openDedField(screen.getByTestId('field-gomi-row'), 'tare');
    expect(screen.getByTestId('field-weight-pad').textContent).toContain('皮重');
    expect((screen.getByTestId('field-pad-ded-dust') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('field-pad-ded-deduction') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('field-pad-ded-dust'));
    expect(screen.getByTestId('field-pad-ded-tare').getAttribute('aria-pressed')).toBe('true'); // 押しても皮重のまま
  });
});

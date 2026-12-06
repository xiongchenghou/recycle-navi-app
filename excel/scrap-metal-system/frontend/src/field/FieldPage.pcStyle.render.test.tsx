// @vitest-environment jsdom
//
// 外場の明細表と車番区を内場の開単と同じ見え方へ（大王 2026-10-27 問答卡「明细表＋车番区一起改」・D 草稿 KdM1fJ）。
// 品名は白い枠＋右に ▾（空行にも枠・字は最初の空行だけ）／車両詳細は ▾ で「変更 ›」は無い／押せない札では枠を出さない。
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';

afterEach(cleanup);

describe('外場の明細表・車番区（内場の開単と同じ見え方）', () => {
  it('品名は行ごとに白い枠＋▾、空行にも枠があり「品名を選ぶ」は最初の空行だけ', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const filled = screen.getAllByTestId('field-row');
    for (const r of filled) expect(r.querySelector('.fm-nbx .dd')).not.toBeNull();
    const blanks = screen.getAllByTestId('field-blank-name');
    expect(blanks.length).toBeGreaterThan(0);
    for (const b of blanks) expect(b.closest('.fm-nbx')).not.toBeNull();
    const hint = (b: Element) => b.querySelector('.ph')?.textContent ?? '';
    expect(blanks.filter((b) => hint(b) === '品名を選ぶ')).toHaveLength(1);
    expect(hint(blanks[0])).toBe('品名を選ぶ');
  });

  it('どの空行の品名枠を押しても品名の選択が開く', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const blanks = screen.getAllByTestId('field-blank-name');
    fireEvent.click(blanks[blanks.length - 1]);
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
  });

  it('押せない間（切断中）は品名の枠も ▾ も出さない（重量の枠と同じ規則）', async () => {
    render(<FieldPage port={createFakeFieldPort('off')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.getAllByTestId('field-row').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.fm-nbx')).toHaveLength(0);
    expect(screen.queryAllByTestId('field-blank-name')).toHaveLength(0);
  });

  it('▾ そのものを押しても品名の選択が開く（▾ は品名の釦の中・既にある行も空行も）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const rowCaret = screen.getAllByTestId('field-row')[0].querySelector('.fm-nbx .dd')!;
    expect(rowCaret.closest('button')).not.toBeNull();
    fireEvent.click(rowCaret);
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
    cleanup();
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getAllByTestId('field-blank-name')[0].querySelector('.dd')!);
    expect(await screen.findByTestId('field-product-sheet')).toBeTruthy();
  });

  it('車両詳細は ▾ で、「変更 ›」の字は無い。見出しは字だけ（v2 で緑の絵を外した・D 定稿 J3TefZ9opoLLkNSu9gMsxq）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const plate = document.querySelector('.fm-platebtn')!;
    expect(plate.querySelector('.dd')?.textContent).toBe('▾');
    expect(plate.textContent).not.toContain('変更');
    // 車番・車両詳細・お客様（見本の 1234 は内場が客を付けた来場・任務 3）。絵は無い
    expect(document.querySelectorAll('.fm-veh .fm-lab .fm-vic')).toHaveLength(0);
    expect([...document.querySelectorAll('.fm-veh .fm-lab')].map((l) => l.textContent)).toEqual(['車番', '車両詳細', 'お客様']);
    expect(document.querySelector('.fm-veh .fm-vbx .fm-big')?.textContent).toBe('1234');
  });
});

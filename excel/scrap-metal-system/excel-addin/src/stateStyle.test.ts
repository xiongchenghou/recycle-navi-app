/**
 * #1690 線上実測③: 作廃の行のすぐ下に手で書いた行が、行ごと取消線になった。
 * 作廃の取消線・灰色の字を行へ直接付けていた → Excel は表の下に足した行へ上の行の書式を写す。
 * 状態で決まる見た目は条件付き書式（状態の値を見る）にし、行へ直接は付けない。前の版の簿は開いたとき 1 回だけ直す。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { colLetter, stateRules } from './excelBook';
import { LEDGER_COLUMNS } from './formulas';

const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
const fn = (name: string, next: string) => src.slice(src.indexOf(name), src.indexOf(next));

describe('作廃の見た目は条件付き書式（行へ直接付けない）', () => {
  it('paintState は取消線も字の色も行へ書かない（状態の欄の直接の塗りは消すだけ）', () => {
    const p = fn('function paintState(', 'export function colLetter(');
    expect(p).not.toContain('strikethrough');
    expect(p).not.toContain('font.color');
    expect(p).not.toContain('fill.color');
    expect(p).toContain('fill.clear()');
  });

  it('規則: 作廃の行は取消線＋灰色の字、状態の欄は 要確認・要選択・作廃 の色。式は状態の列（Z）の 1 行目を相対で見る', () => {
    expect(colLetter(LEDGER_COLUMNS.indexOf('状態'))).toBe('Z');
    expect(colLetter(0)).toBe('A');
    expect(colLetter(26)).toBe('AA');
    const r = stateRules(4);
    expect(r.row).toEqual({ formula: '=$Z4="作廃"', strikethrough: true, color: '#8a8a8a' });
    expect(r.cell).toEqual([
      { formula: '=$Z4="要確認"', fill: '#f8d7d3' },
      { formula: '=$Z4="要選択"', fill: '#fff1b8' },
      { formula: '=$Z4="作廃"', fill: '#e4e4e4' },
    ]);
  });

  it('毎回開くとき入れる（前の版の簿は 1 回だけ、行へ直接付いた取消線・灰色を外してから）', () => {
    const e = fn('async function ensure(', 'ready = true;');
    expect(e).toContain('await stateStyles(ctx, ctx.workbook.tables.getItem(T_LEDGER));');
    const s = fn('async function stateStyles(', 'async function refreshFormulas(');
    expect(s).toContain('body.format.font.strikethrough = false;');
    expect(s).toContain('conditionalFormats.add(Excel.ConditionalFormatType.custom)');
    expect(s).toContain('STATE_STYLE_VER');
  });
});

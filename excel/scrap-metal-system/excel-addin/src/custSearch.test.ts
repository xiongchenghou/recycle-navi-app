import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { plateTyped, nameSearchWanted, PLATE_DEBOUNCE_MS, NAME_DEBOUNCE_MS } from './custSearch';

const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const api = readFileSync(resolve(__dirname, 'api.ts'), 'utf8');
const rule = (sel: string) => { const i = css.indexOf(`${sel}{`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('車号・姓名＝Web と同じ（大王 11-19「照草稿全改」・草稿 LMK4hXtT ③）', () => {
  it('車号: 全角→半角・数字だけ・4 桁まで（Web handlePlateNoChange）', () => {
    expect(plateTyped('１２３４')).toBe('1234');
    expect(plateTyped('12-34')).toBe('1234');
    expect(plateTyped('123456')).toBe('1234');
    expect(plateTyped(' 0 9 ')).toBe('09');
    expect(plateTyped('')).toBe('');
  });
  it('待ち時間は Web と同じ（車号 0・名前 150ms）', () => {
    expect(PLATE_DEBOUNCE_MS).toBe(0);
    expect(NAME_DEBOUNCE_MS).toBe(150);
  });
  it('名前で探すのは: 組字中でない・客が未選択・空でない', () => {
    expect(nameSearchWanted('見本', false, null)).toBe(true);
    expect(nameSearchWanted('見本', true, null)).toBe(false);
    expect(nameSearchWanted('見本', false, 12)).toBe(false);
    expect(nameSearchWanted('  ', false, null)).toBe(false);
  });
  it('打つたびに照会（Enter を待たない）・名前は Web の開単と同じ口（slipCandidates）', () => {
    expect(dlg).toMatch(/plate\.addEventListener\('input'[\s\S]{0,400}schedulePlate\(/);
    expect(dlg).toMatch(/name\.addEventListener\('input'[\s\S]{0,600}scheduleName\(/);
    expect(dlg).toMatch(/compositionend/);
    expect(api).toMatch(/customersSearch:[\s\S]{0,300}\/customers\/search\?q=[\s\S]{0,120}slipCandidates=true/);
  });
  it('選び済みの客は車号を打ち替えても消さない（11-06 の規則）', () => {
    expect(dlg).toMatch(/lookupPlate\(\{ typing: true \}\)/);
    expect(dlg).toMatch(/if \(!opts\.typing \|\| draft\.customerId == null\)/);
  });
  it('見た目: 車号は角 8・2px の青枠／姓名 24px/600', () => {
    expect(rule('.in.plate')).toMatch(/border-radius:8px/);
    expect(rule('.in.plate:focus')).toMatch(/outline:2px solid var\(--blue\)/);
    expect(rule('#f-customer')).toMatch(/font-size:24px/);
    expect(rule('#f-customer')).toMatch(/font-weight:600/);
  });
});

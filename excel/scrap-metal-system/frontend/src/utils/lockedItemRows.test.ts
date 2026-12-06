import { describe, expect, it } from 'vitest';
import type { SlipFormItem } from '../types';
import { lockedItemRowPlan } from './lockedItemRows';

const item = (productName = ''): SlipFormItem => ({ productName, grossWeight: '', emptyWeight: '', dustRate: '', unitPrice: '', amount: '', weightDeduction: '', netWeight: '', dustDeduction: '', priceTaxMode: 'EXCL' } as SlipFormItem);
const rows = (n: number, filled: number[]) => Array.from({ length: n }, (_, i) => item(filled.includes(i) ? `品${i}` : ''));

describe('記入済・打印完の閲覧ページの明細行数（Q-20261008-12・大王「操作員の初期行数で出せ」）', () => {
  it('🔴 初期行数 5・実データ 1 行 → 5 行（空行は畳まない・普通の行高で並べる）', () => {
    expect(lockedItemRowPlan(rows(7, [0]), 5)).toEqual({ rowCount: 5, padCount: 0 });
  });
  it('🔴 初期行数 3・実データ 6 行 → 6 行（実データは全部出す）', () => {
    expect(lockedItemRowPlan(rows(7, [0, 1, 2, 3, 4, 5]), 3)).toEqual({ rowCount: 6, padCount: 0 });
  });
  it('保存済み伝票が実行数ぶんしか持たないとき（1 行）は、足りない行を空行で補う（5 − 1 = 4 行）', () => {
    expect(lockedItemRowPlan(rows(1, [0]), 5)).toEqual({ rowCount: 1, padCount: 4 });
  });
  it('間が空いていても、最後に入力のある行までは出す（行 0 と行 5 だけ入力 → 6 行）。7 行・初期行数 3', () => {
    expect(lockedItemRowPlan(rows(7, [0, 5]), 3)).toEqual({ rowCount: 6, padCount: 0 });
  });
  it('初期行数が 3/5/7 以外の値や壊れた値でも落ちない（3 に倒す）', () => {
    expect(lockedItemRowPlan(rows(7, [0]), undefined as unknown as number)).toEqual({ rowCount: 3, padCount: 0 });
    expect(lockedItemRowPlan(rows(7, [0]), 99)).toEqual({ rowCount: 3, padCount: 0 });
  });
  it('重量引きだけの行も「入力あり」に数える', () => {
    const r = rows(7, []); r[4] = { ...item(), weightDeduction: '3' } as SlipFormItem;
    expect(lockedItemRowPlan(r, 3).rowCount).toBe(5);
  });
});

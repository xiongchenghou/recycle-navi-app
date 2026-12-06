import { describe, expect, it } from 'vitest';
import type { ExpenseAccountOption } from '../types';
import {
  canSubmitQuickAccount,
  isQuickCreateNoResponse,
  CASH_MOVEMENT_GROUP,
  defaultMajorCategory,
  mergeAccountOption,
  selectableMajorCategories,
} from './quickAccount';

const acc = (id: number, major: string, name = `科目${id}`): ExpenseAccountOption =>
  ({ id, code: `X${id}`, name, majorCategory: major });
const accounts = [acc(1, '車両・交通'), acc(2, '車両・交通'), acc(3, '工場用品・作業用品'), acc(4, CASH_MOVEMENT_GROUP), acc(5, 'その他')];

describe('小口現金の科目その場作成の判断', () => {
  it('選べる大分類は既存の順・重複なし・現金の大分類は除く', () => {
    expect(selectableMajorCategories(accounts)).toEqual(['車両・交通', '工場用品・作業用品', 'その他']);
    expect(selectableMajorCategories([])).toEqual([]);
  });

  it('初期値は選んでいる科目の大分類。無い・選べない大分類なら先頭', () => {
    const cats = selectableMajorCategories(accounts);
    expect(defaultMajorCategory(cats, accounts, 3)).toBe('工場用品・作業用品');
    expect(defaultMajorCategory(cats, accounts, '')).toBe('車両・交通');
    expect(defaultMajorCategory(cats, accounts, 4)).toBe('車両・交通');   // 現金の大分類の科目を選んでいても、そこへは足せない
    expect(defaultMajorCategory([], accounts, '')).toBe('');
  });

  it('名前が空白だけ・大分類なし・51 字は作れない', () => {
    expect(canSubmitQuickAccount('清掃用品', '車両・交通')).toBe(true);
    expect(canSubmitQuickAccount('   ', '車両・交通')).toBe(false);
    expect(canSubmitQuickAccount('清掃用品', '')).toBe(false);
    expect(canSubmitQuickAccount('あ'.repeat(50), 'その他')).toBe(true);
    expect(canSubmitQuickAccount('あ'.repeat(51), 'その他')).toBe(false);
  });

  it('追加後の選択肢: 新しい科目は足し、既存が返ったときは重複させない', () => {
    const added = acc(9, '車両・交通', '清掃用品');
    expect(mergeAccountOption(accounts, added)).toHaveLength(accounts.length + 1);
    expect(mergeAccountOption(accounts, accounts[0])).toHaveLength(accounts.length);
  });

  it('応答が無かった（時間切れ・通信断）だけを「もう一度」へ導く。サーバーが答えた失敗は別', () => {
    const axiosErr = (code: string, response?: unknown) => Object.assign(new Error(code), { isAxiosError: true, code, response });
    expect(isQuickCreateNoResponse(axiosErr('ECONNABORTED'))).toBe(true);
    expect(isQuickCreateNoResponse(axiosErr('ETIMEDOUT'))).toBe(true);
    expect(isQuickCreateNoResponse(axiosErr('ERR_NETWORK'))).toBe(true);
    expect(isQuickCreateNoResponse(axiosErr('ERR_BAD_REQUEST', { status: 409 }))).toBe(false);
    expect(isQuickCreateNoResponse(axiosErr('ECONNABORTED', { status: 504 }))).toBe(false);
    expect(isQuickCreateNoResponse(new Error('x'))).toBe(false);
    expect(isQuickCreateNoResponse(null)).toBe(false);
  });
});

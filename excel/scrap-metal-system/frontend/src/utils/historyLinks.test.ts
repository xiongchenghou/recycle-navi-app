import { describe, it, expect } from 'vitest';
import { buildHistoryUrl, HISTORY_PATH } from './historyLinks';

describe('取引履歴へのリンク', () => {
  it('伝票番号は q で渡す — 取引履歴が読むのはこれだけ', () => {
    expect(buildHistoryUrl({ slipNo: 90037 })).toBe('/history?q=90037');
    expect(buildHistoryUrl({ slipNo: '90037' })).toBe('/history?q=90037');
  });

  it('🔴 読めない伝票番号は素の一覧へ — ?q=NaN は「0 件」と見分けがつかない', () => {
    expect(buildHistoryUrl({ slipNo: Number.NaN })).toBe(HISTORY_PATH);
    expect(buildHistoryUrl({ slipNo: 0 })).toBe(HISTORY_PATH);
    expect(buildHistoryUrl({ slipNo: -1 })).toBe(HISTORY_PATH);
    expect(buildHistoryUrl({ slipNo: 'abc' })).toBe(HISTORY_PATH);
  });

  it('検索語は符号化する（車号も顧客名も同じ入口）', () => {
    expect(buildHistoryUrl({ search: '田中商店' })).toBe('/history?q=' + encodeURIComponent('田中商店'));
    expect(buildHistoryUrl({ search: '1234' })).toBe('/history?q=1234');
    expect(buildHistoryUrl({ search: '  ' })).toBe(HISTORY_PATH);
  });

  it('補打キュー', () => {
    expect(buildHistoryUrl({ queue: 'open' })).toBe('/history?queue=open');
  });
});

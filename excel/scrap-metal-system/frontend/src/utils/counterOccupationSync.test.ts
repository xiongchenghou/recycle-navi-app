import { describe, expect, it } from 'vitest';
import {
  occupationChangedByOther, occupationFromDisplaySync, occupationFromSessionView, occupationToAdopt, withSyncedOccupation,
} from './counterOccupationSync';

describe('職業の両側入力（大王 2026-09-27「两边录入」・草稿 K）', () => {
  it('display / 受付条から正本と書き手を読む（書き手の記録が無ければ null）', () => {
    expect(occupationFromDisplaySync({ occupation: '会社員', plateSync: { who: { occupation: 'OPERATOR' } } }))
      .toEqual({ value: '会社員', who: 'OPERATOR' });
    expect(occupationFromDisplaySync({ occupation: '会社員' })).toBeNull();
    expect(occupationFromSessionView({ occupation: '自営業', who: { occupation: 'CUSTOMER' } }))
      .toEqual({ value: '自営業', who: 'CUSTOMER' });
    expect(occupationFromSessionView({ who: { plateKana: 'CUSTOMER' } })).toBeNull();
    expect(occupationFromSessionView(null)).toBeNull();
  });

  it('相手が最後に書き、手元と違い、いま選んでいなければ取り込む', () => {
    expect(occupationToAdopt({ value: '自営業', who: 'OPERATOR' }, '会社員', 'CUSTOMER', false)).toBe('自営業');
    expect(occupationToAdopt({ value: '自営業', who: 'CUSTOMER' }, '会社員', 'CUSTOMER', false)).toBeNull();
    expect(occupationToAdopt({ value: '自営業', who: 'OPERATOR' }, '自営業', 'CUSTOMER', false)).toBeNull();
    expect(occupationToAdopt({ value: '自営業', who: 'OPERATOR' }, '会社員', 'CUSTOMER', true)).toBeNull();
    expect(occupationToAdopt(null, '会社員', 'CUSTOMER', false)).toBeNull();
  });

  it('知らせるのは、前に見た値から相手の書き込みで変わったときだけ（初めて見た値では言わない）', () => {
    expect(occupationChangedByOther({ value: '会社員', who: 'CUSTOMER' }, { value: '自営業', who: 'OPERATOR' }, 'CUSTOMER')).toBe(true);
    expect(occupationChangedByOther(null, { value: '自営業', who: 'OPERATOR' }, 'CUSTOMER')).toBe(false);
    expect(occupationChangedByOther({ value: '会社員', who: 'OPERATOR' }, { value: '自営業', who: 'CUSTOMER' }, 'CUSTOMER')).toBe(false);
  });

  it('🔴 主档へ書くときは正本（最後の一回）を申告に重ねる。正本が無ければ申告のまま', () => {
    const json = JSON.stringify({ declared: { name: '架空 花子', occupation: '会社員' } });
    expect(JSON.parse(withSyncedOccupation(json, { value: '自営業', who: 'OPERATOR' })!).declared.occupation).toBe('自営業');
    expect(withSyncedOccupation(json, null)).toBe(json);
    expect(JSON.parse(withSyncedOccupation(null, { value: '自営業', who: 'OPERATOR' })!).declared.occupation).toBe('自営業');
    expect(withSyncedOccupation('{broken', { value: '自営業', who: 'OPERATOR' })).toBe('{broken');
  });
});

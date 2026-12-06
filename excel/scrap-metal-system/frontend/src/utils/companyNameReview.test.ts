import { describe, expect, it } from 'vitest';
import type { CompanyNameReviewList, CompanyNameReviewRow } from '../api/nta';
import { filterReviewRows, reasonKeys, renamedSinceCheck, reviewProgress, sameAsOfficial } from './companyNameReview';

const row = (p: Partial<CompanyNameReviewRow>): CompanyNameReviewRow => ({
  customerId: 1, currentName: 'ｸｰﾙｽﾞ㈱', checkedName: 'ｸｰﾙｽﾞ㈱', grade: 'HIGH', ...p,
});

describe('companyNameReview — 社名点検の一覧の見せ方', () => {
  it('理由の符号を i18n キーへ。重複（AI と AI_READING）は 1 つ・知らない符号は出さない', () => {
    expect(reasonKeys('AI,AI_READING,NAME_EXACT,WHATEVER')).toEqual(['ai', 'nameExact']);
    expect(reasonKeys('CORE,NAME_EXACT,REGION')).toEqual(['core', 'nameExact', 'region']);
    expect(reasonKeys(null)).toEqual([]);
  });
  it('等級で絞る', () => {
    const rows = [row({ grade: 'HIGH' }), row({ grade: 'CHECK', customerId: 2 })];
    expect(filterReviewRows(rows, 'CHECK').map((r) => r.customerId)).toEqual([2]);
    expect(filterReviewRows(rows, 'ALL')).toHaveLength(2);
  });
  it('点検後に名前が変わった行・正式名と同じ行を見分ける', () => {
    expect(renamedSinceCheck(row({ currentName: '株式会社クールズ' }))).toBe(true);
    expect(renamedSinceCheck(row({}))).toBe(false);
    expect(sameAsOfficial(row({ currentName: '株式会社クールズ', officialName: '株式会社クールズ' }))).toBe(true);
    expect(sameAsOfficial(row({ officialName: null }))).toBe(false);
  });
  it('進み具合: 法人以外も点検済みに数える・止めてある／ID なし／動いている', () => {
    const list: CompanyNameReviewList = {
      enabled: false, configured: true, dailyLimit: 200, remainingToday: 200, liveCustomers: 9000,
      countsByGrade: { HIGH: 3, CHECK: 1, NOT_CORPORATE: 20 }, rows: [],
    };
    expect(reviewProgress(list)).toMatchObject({ scanned: 24, total: 9000, corporate: 4, state: 'DISABLED', ai: null });
    expect(reviewProgress({ ...list, aiDailyLimit: 100, aiRemainingToday: 98, aiBusinessDailyLimit: 300 }).ai)
      .toEqual({ remaining: 98, limit: 100, businessLimit: 300 });
    expect(reviewProgress({ ...list, enabled: true, configured: false }).state).toBe('NOT_CONFIGURED');
    expect(reviewProgress({ ...list, enabled: true }).state).toBe('RUNNING');
  });
});

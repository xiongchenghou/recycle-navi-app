// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ntaApi, type CompanyNameReviewList } from '../../api/nta';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CompanyNameReviewDialog from './CompanyNameReviewDialog';

vi.mock('../../api/nta', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/nta')>();
  return { ...actual, ntaApi: { ...actual.ntaApi, companyNameReviews: vi.fn() } };
});
const companyNameReviews = vi.mocked(ntaApi.companyNameReviews);

const list: CompanyNameReviewList = {
  enabled: false, configured: true, dailyLimit: 200, remainingToday: 200, liveCustomers: 9258,
  aiDailyLimit: 100, aiRemainingToday: 100, aiBusinessDailyLimit: 300,
  countsByGrade: { HIGH: 1, CHECK: 1, NOT_CORPORATE: 30 },
  rows: [
    { customerId: 1, currentName: '株式会社クールズ', checkedName: 'ｸｰﾙｽﾞ㈱', grade: 'HIGH', officialName: '株式会社クールズ',
      address: '神奈川県横浜市鶴見区1-2-3', registrationNumber: 'T1234567890123', invoiceRegistered: true,
      reasons: 'CORE,NAME_EXACT' },
    { customerId: 2, currentName: 'Green Metal㈱', checkedName: 'Green Metal㈱', grade: 'CHECK', officialName: 'グリーンメタル株式会社',
      candidateCount: 2, reasons: 'ENGLISH,NAME_CLOSE' },
  ],
};

describe('CompanyNameReviewDialog — 社名点検の一覧（読むだけ）', () => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    companyNameReviews.mockResolvedValue({ data: list } as never);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('進み具合と「止めてある」を出し、行・理由・改名の注記を並べる', async () => {
    render(<CompanyNameReviewDialog onClose={vi.fn()} />);
    const progress = await screen.findByTestId('company-name-review-progress');
    expect(progress.textContent).toContain('点検 32 / 9258 人（うち法人 2 社）');
    expect(progress.textContent).toContain('自動点検は止めてあります');
    expect(screen.getByTestId('company-name-review-ai').textContent)
      .toBe('AI の読み（規則で見つからない社だけ）本日 残り 100 / 100 回 —— 開単・柜台の 300 回とは別枠');
    expect(screen.getByText('神奈川県横浜市鶴見区1-2-3')).toBeTruthy();
    expect(screen.getByText('会社の種類の書き方・名前が一致')).toBeTruthy();
    expect(screen.getByText('点検したときの名前：ｸｰﾙｽﾞ㈱')).toBeTruthy();
    expect(screen.getByText('候補 2 社')).toBeTruthy();
  });

  it('確からしさで絞る（要確認だけ）', async () => {
    render(<CompanyNameReviewDialog onClose={vi.fn()} />);
    await screen.findByTestId('company-name-review-progress');
    fireEvent.click(screen.getByRole('button', { name: /^要確認/ }));
    expect(screen.queryByText('神奈川県横浜市鶴見区1-2-3')).toBeNull();
    expect(screen.getByText('グリーンメタル株式会社')).toBeTruthy();
  });
});

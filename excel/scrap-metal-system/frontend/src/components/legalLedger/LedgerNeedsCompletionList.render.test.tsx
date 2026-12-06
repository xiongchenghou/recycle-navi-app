// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LedgerNeedsCompletionList } from './LedgerNeedsCompletionList';
import type { LedgerNeedsCompletionRow } from '../../api/legalLedger';

afterEach(cleanup);

const row = (o: Partial<LedgerNeedsCompletionRow>): LedgerNeedsCompletionRow => ({
  slipId: 1, slipNo: 90001, transactedOn: '2026-10-01', counterpartyName: '架空 太郎',
  totalAmount: 50000, slipStatus: 'PRINTED', reasonText: '未確認・要補完（署名なしで強制印刷）', ...o,
});

describe('裁定 92: 要補完の一覧', () => {
  it('件数と理由を出し、伝票が在る行は履歴へ飛べる', () => {
    render(<MemoryRouter><LedgerNeedsCompletionList rows={[row({})]} /></MemoryRouter>);
    const box = screen.getByTestId('legal-ledger-needs-completion');
    expect(box.textContent).toContain('未確認・要補完');
    expect(screen.getByRole('link', { name: '90001' })).toBeTruthy();
  });
  it('🔴 物理削除された伝票は開けないので番号だけ・作廃はそう言う', () => {
    render(<MemoryRouter><LedgerNeedsCompletionList rows={[row({ slipId: null, slipStatus: null, slipNo: 90002 }), row({ slipId: 3, slipStatus: 'VOID', slipNo: 90003 })]} /></MemoryRouter>);
    expect(screen.queryByRole('link', { name: '90002' })).toBeNull();
    expect(screen.getByRole('link', { name: '90003' })).toBeTruthy();
  });
});

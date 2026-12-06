// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Customer } from '../../types';

vi.mock('../../api/customers', () => ({ customerApi: { listContacts: vi.fn(async () => ({ data: [] })) } }));
vi.mock('../../api/idDocuments', () => ({ idDocumentApi: { getSideImage: vi.fn(() => new Promise(() => {})) } }));

import CustomerCandidateRow from './CustomerCandidateRow';

/**
 * 大王 2026-12-06 卡答 ②: 候補の「そのまま確認できます」は「OCR へ渡す」の予告と同じ判断（後端 preview）。
 * 使えない理由が来たら「期限切れ・要再読取」等に替える。理由の無い「読み取り」は今までの字のまま。
 */
function row(evidence: Customer['counterEvidence']) {
  const customer = { id: 9, name: '見本 次郎', plateNo: '1234', corporate: false, phone: '000', counterEvidence: evidence } as unknown as Customer;
  render(<CustomerCandidateRow customer={customer} testMode={false} context="new-slip" highlighted={false}
    identity={<span>{customer.name}</span>} details={null} plate={<span>{customer.plateNo}</span>}
    history={null} actions={null} onSelect={vi.fn()} onContinue={vi.fn()} onHover={vi.fn()} />);
  return screen.getByTestId('candidate-state').textContent;
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
});
afterEach(() => cleanup());

describe('候補の状態 = 釦の予告と同じ理由', () => {
  it('🔴 期限切れ・期限不明・住所なしは「要再読取」、読んだ写しが無いのは「要読取」', () => {
    expect(row({ hasFrontImage: true, phonePresent: true, reusableFrontLive: false, reuseReasonLive: 'FRONT_EXPIRED' })).toBe('期限切れ・要再読取');
    cleanup();
    expect(row({ hasFrontImage: true, phonePresent: true, reusableFrontLive: false, reuseReasonLive: 'FRONT_EXPIRY_UNKNOWN' })).toBe('期限不明・要再読取');
    cleanup();
    expect(row({ hasFrontImage: true, phonePresent: true, reusableFrontLive: false, reuseReasonLive: 'MASTER_PROFILE_INCOMPLETE' })).toBe('住所なし・要再読取');
    cleanup();
    expect(row({ hasFrontImage: false, phonePresent: true, reusableFrontLive: false, reuseReasonLive: 'NO_STORED_FRONT' })).toBe('未確認・要読取');
  });
  it('理由が来ない「読み取り」は今までの字・テストの回はテストの理由を読む', () => {
    expect(row({ hasFrontImage: true, phonePresent: true, reusableFrontLive: false })).toBe('証明書を読み取り');
    cleanup();
    const customer = { id: 9, name: '見本', plateNo: '1', corporate: false, phone: '000',
      counterEvidence: { hasFrontImage: true, phonePresent: true, reusableFrontLive: true, reusableFrontTest: false, reuseReasonTest: 'FRONT_EXPIRED' } } as unknown as Customer;
    render(<CustomerCandidateRow customer={customer} testMode={true} context="new-slip" highlighted={false}
      identity={<span />} details={null} plate={<span />} history={null} actions={null} onSelect={vi.fn()} onContinue={vi.fn()} onHover={vi.fn()} />);
    expect(screen.getByTestId('candidate-state').textContent).toBe('期限切れ・要再読取');
  });
});

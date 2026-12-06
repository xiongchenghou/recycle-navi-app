// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Customer } from '../../types';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../api/customers', () => ({
  customerApi: {
    listContacts: vi.fn(async () => ({ data: [
      { id: 41, customerId: 7, name: '架空 来る人', primary: true },
      { id: 42, customerId: 7, name: '架空 しまった人', primary: false, manage: { hiddenAt: '2026-10-31T10:00:00' } },
      { id: 43, customerId: 7, name: '架空 もう一人', primary: false },
    ] })),
  },
}));
vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: { getSideImage: vi.fn(() => new Promise(() => {})) },
}));

import CustomerCandidateRow from './CustomerCandidateRow';

const corporate = { id: 7, name: '株式会社架空運輸', plateNo: '88', corporate: true } as unknown as Customer;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe('候補行の司機の帯（裁定 168：「不再来了，收起」でしまった人は選ぶ所に出さない・裁定 175）', () => {
  it('🔴 しまった司機は帯のカードに出さない・人数にも数えない・来る人は出す', async () => {
    render(<CustomerCandidateRow customer={corporate} testMode={false} context="new-slip" highlighted={false}
      identity={<span>{corporate.name}</span>} details={null} plate={<span>88</span>} history={null} actions={null}
      onSelect={vi.fn()} onContinue={vi.fn()} onHover={vi.fn()} />);
    expect(await screen.findByTestId('candidate-driver-41')).toBeTruthy();
    expect(screen.getByTestId('candidate-driver-43')).toBeTruthy();
    expect(screen.queryByTestId('candidate-driver-42')).toBeNull();
    expect(screen.queryByText('架空 しまった人')).toBeNull();
    expect(screen.getByTestId('candidate-corp-badge').textContent).toContain('2');
  });
});

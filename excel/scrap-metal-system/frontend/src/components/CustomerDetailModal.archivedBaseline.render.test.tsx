// @vitest-environment jsdom
//
// V79: 顧客詳細の回数・金額は履歴退避（2026-09-01）の分を含む通算になったが、
// 月別推移・品目構成は退避後の明細しか無い。黙っていると「529回なのに柱が 2 本」が
// 不具合として報告されるので、退避分があるときだけ 1 行で言う。

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const getDetailMock = vi.fn();

vi.mock('../api/customers', () => ({
  customerApi: {
    getDetail: (...a: unknown[]) => getDetailMock(...a),
    update: () => Promise.resolve({ data: {} }),
    getTransactions: () => Promise.resolve({ data: { list: [], total: 0 } }),
    updatePhoto: () => Promise.resolve({ data: {} }),
  },
}));
vi.mock('../api/slips', () => ({ slipApi: { getById: () => Promise.resolve({ data: {} }) } }));
vi.mock('../api/idDocuments', () => ({
  idDocumentApi: {
    getStatus: () => Promise.resolve({ data: { copied: false, sides: [] } }),
    getOcr: () => Promise.resolve({ data: {} }),
  },
  scannerAgentApi: { status: () => Promise.resolve({ data: { online: false } }) },
}));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../stores/useSlipTabStore', () => ({
  useSlipTabStore: Object.assign(() => vi.fn(), { getState: () => ({ addTabFromSlipCopy: vi.fn() }) }),
}));

import CustomerDetailModal from './CustomerDetailModal';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  getDetailMock.mockReset();
});
afterEach(cleanup);

async function open(over: Record<string, unknown>) {
  getDetailMock.mockResolvedValue({
    data: {
      id: 42, name: '佐藤', plateNo: '8884', region: '相模', plateRegion: '相模',
      plateClass: '300', plateKana: 'く', features: '', photo: null,
      totalTransactions: 529, totalAmount: 340000, totalWeight: 1000,
      firstTransactionDate: '2019-04-01T10:00:00', lastTransactionDate: '2026-09-06T10:00:00',
      topProducts: [], monthlyTrend: [], productComposition: [],
      ...over,
    },
  });
  render(<CustomerDetailModal customerId={42} onClose={() => {}} layerToken="test:customer" />);
  await screen.findByTestId('customer-kind-field');
}

describe('V79: 履歴退避分があるときだけ「うち移行前 N回」と言う', () => {
  it('退避分 526 回 → 注記が出て、退避日と回数を言う', async () => {
    await open({ archivedTransactions: 526 });
    const note = await screen.findByTestId('archived-baseline-note');
    expect(note.textContent).toContain('2026-09-01');
    expect(note.textContent).toContain('うち移行前 526回');
    expect(note.textContent).toContain('月別推移・品目構成は移行後のみ');
  });

  it('退避分 0（退避後に登録した新客）→ 注記は出ない', async () => {
    await open({ archivedTransactions: 0 });
    expect(screen.queryByTestId('archived-baseline-note')).toBeNull();
  });

  it('後端が古くて項目自体が無い（undefined）→ 注記は出ない（不明を退避ありに倒さない）', async () => {
    await open({});
    expect(screen.queryByTestId('archived-baseline-note')).toBeNull();
  });
});

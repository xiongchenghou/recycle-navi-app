// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';

const customerApi = vi.hoisted(() => ({ mergePreview: vi.fn(), merge: vi.fn() }));
vi.mock('../../api/customers', () => ({ customerApi }));
vi.mock('../../hooks/useCustomerSearch', () => ({
  useCustomerSearch: () => ({
    results: [], loading: false, noMatch: false,
    search: vi.fn(), searchByName: vi.fn(), clear: vi.fn(),
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import CustomerMergeWizard from './CustomerMergeWizard';

describe('CustomerMergeWizard i18n', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLayoutStore.setState({ locale: 'ja-JP' });
  });
  afterEach(cleanup);

  it('言語切替で案内だけを替え、顧客名を翻訳せずプレビューAPIを呼ばない', async () => {
    render(
      <CustomerMergeWizard
        initialTarget={{ id: 7, name: '株式会社テスト', plateNo: '1234', region: '', features: '' }}
        onClose={vi.fn()}
        onMerged={vi.fn()}
      />
    );
    expect(screen.getByRole('dialog', { name: '顧客統合' })).toBeTruthy();

    await act(async () => { useLayoutStore.setState({ locale: 'zh-CN' }); });
    expect(screen.getByRole('dialog', { name: '客户合并' })).toBeTruthy();
    expect(screen.getByText('株式会社テスト')).toBeTruthy();

    await act(async () => { useLayoutStore.setState({ locale: 'en-US' }); });
    expect(screen.getByRole('dialog', { name: 'Merge customers' })).toBeTruthy();
    expect(screen.getByText('株式会社テスト')).toBeTruthy();
    expect(customerApi.mergePreview).not.toHaveBeenCalled();
  });
});

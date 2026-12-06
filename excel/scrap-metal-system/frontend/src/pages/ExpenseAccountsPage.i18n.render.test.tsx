// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ExpenseAccountsPage from './ExpenseAccountsPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { expenseAccountApi } from '../api/expenseAccounts';

vi.mock('../api/expenseAccounts', () => ({
  expenseAccountApi: {
    getAccounts: vi.fn(),
    getAliases: vi.fn(),
    getUnclassified: vi.fn(),
    updateAccount: vi.fn(),
    deleteAccount: vi.fn(),
    createAccount: vi.fn(),
    createAlias: vi.fn(),
    deleteAlias: vi.fn(),
    classify: vi.fn(),
    assignAccount: vi.fn(),
  },
}));

const account = {
  id: 1,
  code: 'V01',
  majorCategory: '車両・交通',
  name: 'ガソリン代',
  sortOrder: 110,
  isActive: true,
  isFallback: false,
  aliasCount: 1,
};

beforeEach(() => {
  vi.mocked(expenseAccountApi.getAccounts).mockResolvedValue({ data: [account] } as never);
  vi.mocked(expenseAccountApi.getAliases).mockResolvedValue({ data: [] } as never);
  vi.mocked(expenseAccountApi.getUnclassified).mockResolvedValue({ data: [] } as never);
  useAuthStore.setState({ role: 'ADMIN' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ExpenseAccountsPage language and business-data boundary', () => {
  it.each([
    ['zh-CN', '费用科目管理', '旧名称映射', '本月没有未分类费用'],
    ['en-US', 'Expense Accounts', 'Legacy name mapping', 'No unclassified expenses for this month'],
  ] as const)('%s translates controls while preserving account master data', async (locale, title, aliasHeading, emptyText) => {
    useLayoutStore.setState({ locale });

    render(<MemoryRouter><ExpenseAccountsPage /></MemoryRouter>);

    // 🔴 この画面は**3 本の応答**（科目・旧名・未分類）が別々に返ってくる。見出しだけ
    //    await して残りを同期 `getBy` で取ると、機械が混んだ日に「まだ来ていない」を掴む。
    //    ⚠️ 取得源が幾つあるか数えて、**その全部を待つ** —— 1 本待てば揃う、ではない。
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByRole('heading', { name: aliasHeading })).toBeTruthy();
    expect(await screen.findByText(emptyText)).toBeTruthy();          // getUnclassified 由来
    expect(await screen.findByText('ガソリン代')).toBeTruthy();        // getAccounts 由来
    expect(await screen.findByRole('heading', { name: '車両・交通' })).toBeTruthy(); // 同上
  });
});

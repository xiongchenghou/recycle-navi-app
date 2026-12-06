// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OperatorManagementPage from './OperatorManagementPage';
import { operatorAdminApi } from '../api/operators';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
vi.mock('../api/operators', () => ({
  operatorAdminApi: {
    list: vi.fn(),
    create: vi.fn(),
    changeRole: vi.fn(),
    changeActive: vi.fn(),
    resetPassword: vi.fn(),
    listLoginLocks: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const operator = {
  id: 12,
  name: '非常に長い現場操作員氏名 テスト',
  loginCode: 'long-mobile-operator',
  role: 'OPERATOR',
  active: true,
  lastLoginAt: '2026-09-07T10:20:00',
};

beforeEach(() => {
  vi.mocked(operatorAdminApi.list).mockResolvedValue({ data: [operator] } as never);
  vi.mocked(operatorAdminApi.listLoginLocks).mockResolvedValue({ data: [] } as never);
  useAuthStore.setState({ operatorId: 99, role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'zh-CN' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OperatorManagementPage mobile task layout', () => {
  it('1 人 1 枚のカード・表は出さない・⋯ は 48px の的（裁定 305〔仮番〕・D 稿 ⑥）', async () => {
    render(<MemoryRouter><OperatorManagementPage /></MemoryRouter>);

    const list = await screen.findByTestId('operator-mobile-list');
    expect(list).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText(operator.name)).toBeTruthy();
    expect(screen.getByText(operator.loginCode)).toBeTruthy();
    // 原生の下拉は既定の画面に置かない
    expect(screen.queryByRole('combobox')).toBeNull();
    const menu = screen.getByTestId(`operator-menu-${operator.id}`);
    expect(menu.className).toContain('h-12');
    expect(menu.className).toContain('w-12');
    expect(menu.getAttribute('aria-label')).toContain(operator.name);
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AppearanceSettingsPage from './AppearanceSettingsPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useCompanyNavigationDefaultsStore } from '../stores/useCompanyNavigationDefaultsStore';
import { DEFAULT_MOBILE_ORDER, DEFAULT_NAV_ORDER } from '../navPrefs';
import { companySettingsApi } from '../api/companySettings';

vi.mock('../api/companySettings', () => ({
  companySettingsApi: {
    getNavigationDefaults: vi.fn(),
    saveNavigationDefaults: vi.fn(),
  },
}));

const getDefaults = vi.mocked(companySettingsApi.getNavigationDefaults);
const saveDefaults = vi.mocked(companySettingsApi.saveNavigationDefaults);

describe('AppearanceSettingsPage company navigation defaults', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ role: 'ADMIN' });
    useLayoutStore.setState({ locale: 'zh-CN', navPrefs: null, theme: 'light', resolvedTheme: 'light' });
    useCompanyNavigationDefaultsStore.setState({ defaults: null, loaded: false, loading: false });
    getDefaults.mockResolvedValue({
      data: { order: [...DEFAULT_NAV_ORDER], mobileOrder: [...DEFAULT_MOBILE_ORDER] },
    } as never);
    saveDefaults.mockResolvedValue({
      data: { order: [...DEFAULT_NAV_ORDER], mobileOrder: [...DEFAULT_MOBILE_ORDER] },
    } as never);
  });

  it('separates personal device order from the ADMIN-only company defaults and saves both company channels', async () => {
    render(<MemoryRouter><AppearanceSettingsPage /></MemoryRouter>);

    expect(await screen.findByText('公司菜单默认顺序')).toBeTruthy();
    expect(screen.getAllByText('电脑侧边栏')).toHaveLength(2);
    expect(screen.getAllByText('手机底部标签')).toHaveLength(2);
    expect(screen.getByText(/该顺序只保存在当前设备，并优先于公司默认顺序/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '保存公司默认' }));
    await waitFor(() => expect(saveDefaults).toHaveBeenCalledWith({
      order: [...DEFAULT_NAV_ORDER],
      mobileOrder: [...DEFAULT_MOBILE_ORDER],
    }));
  });

  it('does not expose the company editor to OPERATOR', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    render(<MemoryRouter><AppearanceSettingsPage /></MemoryRouter>);

    await waitFor(() => expect(getDefaults).toHaveBeenCalled());
    expect(screen.queryByText('公司菜单默认顺序')).toBeNull();
  });
});

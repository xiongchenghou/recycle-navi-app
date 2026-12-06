// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccessDenied } from './RequireRole';
import ShortcutHelpOverlay from './ShortcutHelpOverlay';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'OPERATOR' });
});
afterEach(cleanup);

describe('shared shell i18n', () => {
  it('权限不足页跟随语言切换', () => {
    render(<MemoryRouter><AccessDenied /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '此功能仅限管理员（ADMIN）使用' })).toBeTruthy();
    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(screen.getByRole('heading', { name: 'This feature is available to administrators (ADMIN) only' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to home' })).toBeTruthy();
  });

  it('快捷键内容跟随语言切换，实际快捷键保持不变', () => {
    render(<ShortcutHelpOverlay />);
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.getByRole('dialog', { name: '键盘快捷键列表' })).toBeTruthy();
    expect(screen.getByText('新建订单标签')).toBeTruthy();
    expect(screen.getAllByText('Ctrl').length).toBeGreaterThan(0);
    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcut list' })).toBeTruthy();
    expect(screen.getByText('Open a new order tab')).toBeTruthy();
    expect(screen.getAllByText('Ctrl').length).toBeGreaterThan(0);
  });
});

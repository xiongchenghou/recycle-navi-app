// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldForceDeleteDialog from './FieldForceDeleteDialog';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { ComponentProps } from 'react';
import type { SlipTabState } from '../types';
import * as force from '../utils/fieldForceEnd';

/** 管理者の「外場来場を強制削除」（大王 2026-10-12・D 草稿 field-force-delete-v2）。後端が ADMIN を確かめるので、画面は入口を管理者だけに出す */
const emptyTab = useSlipTabStore.getState().tabs[0];
const fieldTab = (): SlipTabState => ({ ...emptyTab, id: 'f1', plateNo: '1234', customerName: '山田金属',
  fieldWork: { workId: 'w1', shiftId: 's1' } });

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k), clear: () => saved.clear() });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useSlipTabStore.setState({ tabs: [fieldTab()], tabOrder: ['f1'], activeTabId: 'f1' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 7 });
  vi.spyOn(force, 'fieldDeviceKeyFor').mockReturnValue('dev-1');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('強制削除の確認框', () => {
  it('「強制削除」で後端へ送り、成功したら標签は「外場で削除」になる（入力は残る）', async () => {
    const spy = vi.spyOn(force, 'forceEndFieldWork').mockResolvedValue('ended');
    const onClose = vi.fn();
    render(<FieldForceDeleteDialog tabId="f1" onClose={onClose} />);
    fireEvent.click(screen.getByTestId('field-force-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith('dev-1', 'w1');
    const tab = useSlipTabStore.getState().tabs[0];
    expect(tab.fieldWork?.discardedAt).toBeTypeOf('number');
    expect(tab.customerName).toBe('山田金属');
  });
  it('「やめる」と Esc は何も送らず何も変えない', () => {
    const spy = vi.spyOn(force, 'forceEndFieldWork');
    const onClose = vi.fn();
    render(<FieldForceDeleteDialog tabId="f1" onClose={onClose} />);
    fireEvent.click(screen.getByText('やめる'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(spy).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().tabs[0].fieldWork?.discardedAt).toBeUndefined();
  });
  it('伝票になっていれば橙の「削除できません」＋閉じるだけ。標签は変わらない', async () => {
    vi.spyOn(force, 'forceEndFieldWork').mockResolvedValue('hasSlip');
    render(<FieldForceDeleteDialog tabId="f1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('field-force-confirm'));
    await waitFor(() => expect(screen.getByTestId('field-force-dialog').getAttribute('data-phase')).toBe('hasSlip'));
    expect(screen.getByText(/伝票の取消を使ってください/)).not.toBeNull();
    expect(screen.queryByText('強制削除')).toBeNull();
    expect(useSlipTabStore.getState().tabs[0].fieldWork?.discardedAt).toBeUndefined();
  });
});

describe('入口は管理者だけ', () => {
  const props = (): ComponentProps<typeof TabBar> => ({ tabs: [fieldTab()], tabOrder: ['f1'], activeTabId: 'f1',
    onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(), onCloseOthers: vi.fn(), onCloseAll: vi.fn(), onReorder: vi.fn(),
    onCopyTab: vi.fn(), onRefreshTab: vi.fn(), onOpenDrafts: vi.fn(), onOpenHistory: vi.fn() });
  const open = (container: HTMLElement) => fireEvent.click(container.querySelector('.entry-tabbar:not(.entry-tabbar--mobile) [data-testid="field-tab-more"]')!);

  it('管理者の「…」メニューの最下段に「外場来場を強制削除」＋「管理者」', () => {
    const { container } = render(<TabBar {...props()} />);
    open(container);
    expect(screen.getByText('外場来場を強制削除')).not.toBeNull();
    expect(screen.getByText('管理者')).not.toBeNull();
  });
  it('操作員のメニューには無い', () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    const { container } = render(<TabBar {...props()} />);
    open(container);
    expect(screen.queryByText('外場来場を強制削除')).toBeNull();
  });
});

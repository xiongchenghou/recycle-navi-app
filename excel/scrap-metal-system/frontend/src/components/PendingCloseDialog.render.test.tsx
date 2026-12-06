// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PendingCloseDialog from './PendingCloseDialog';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';

const base = useSlipTabStore.getState().tabs[0];
const tab = { ...base, id: 'a', plateNo: '4112', customerName: '高草木', pendingConfirm: 'ledger' } as SlipTabState;
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('未処理の確認が残る標签を閉じる前の注意（Q-20261008-10）', () => {
  it('🔴 「戻って処理する」が主で、Esc は閉じず戻る側。「このまま閉じる」だけが閉じる', () => {
    const onBack = vi.fn(); const onCloseAnyway = vi.fn();
    render(<PendingCloseDialog tabs={[tab]} onBack={onBack} onCloseAnyway={onCloseAnyway} />);
    expect(screen.getByRole('dialog').textContent).toContain('出納帳への記入');
    expect(document.activeElement?.textContent).toBe('戻って処理する');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onCloseAnyway).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'このまま閉じる' }));
    expect(onCloseAnyway).toHaveBeenCalledTimes(1);
  });
});

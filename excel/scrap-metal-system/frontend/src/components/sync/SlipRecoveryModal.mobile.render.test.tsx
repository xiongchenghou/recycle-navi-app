// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../stores/useAuthStore';
import { useLayoutStore } from '../../stores/useLayoutStore';

vi.mock('../../api/slips', () => ({ slipApi: { recover: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import SlipRecoveryModal from './SlipRecoveryModal';

describe('SlipRecoveryModal mobile item layout', () => {
  beforeEach(() => {
    useAuthStore.setState({ operatorName: '検証担当', role: 'ADMIN' });
    useLayoutStore.setState({ locale: 'ja-JP' });
  });

  afterEach(cleanup);

  it('keeps the seven-row limit while rendering touch cards without a mobile table dependency', () => {
    const { container } = render(
      <SlipRecoveryModal
        slipNo={50001}
        businessDate="2026-09-07"
        today="2026-09-07"
        onClose={vi.fn()}
        onRecovered={vi.fn()}
      />,
    );

    const add = screen.getByRole('button', { name: '+ 行を追加' });
    for (let i = 0; i < 6; i += 1) fireEvent.click(add);

    const mobile = screen.getByTestId('recovery-mobile-items');
    expect(mobile.querySelectorAll('section')).toHaveLength(7);
    expect(mobile.querySelectorAll('input')).toHaveLength(21);
    expect((add as HTMLButtonElement).disabled).toBe(true);

    const tableWrapper = container.querySelector('table')?.parentElement;
    expect(tableWrapper?.className).toContain('hidden md:block');
    expect(screen.getByRole('dialog').className).toContain('system-modal--mobile-full');
  });

  it('uses the shared focus and coarse-pointer sizing classes on mobile controls', () => {
    render(
      <SlipRecoveryModal
        slipNo={50001}
        businessDate="2026-09-07"
        today="2026-09-07"
        onClose={vi.fn()}
        onRecovered={vi.fn()}
      />,
    );

    const mobile = screen.getByTestId('recovery-mobile-items');
    expect(mobile.querySelector('input')?.className).toContain('system-field');
    expect(screen.getByRole('button', { name: '閉じる' }).className).toContain('system-modal__close');
    expect(screen.getByRole('button', { name: '+ 行を追加' }).className).toContain('system-action');
  });
});

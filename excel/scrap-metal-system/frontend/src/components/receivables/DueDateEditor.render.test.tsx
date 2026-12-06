// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DueDateEditor from './DueDateEditor';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { shipmentApi } from '../../api/shipments';

vi.mock('../../api/shipments', () => ({ shipmentApi: { patchDueDate: vi.fn(async () => ({})) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('DueDateEditor', () => {
  it('🔴 無い日付を打ったら保存できない。直せば打った日付で保存する', async () => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    const onSaved = vi.fn();
    render(<DueDateEditor shipmentId={7} value="2026-03-10" onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button'));
    const input = screen.getByRole('textbox', { name: '入金予定日' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2026/02/30' } });
    fireEvent.blur(input);
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(true));
    fireEvent.click(save);
    expect(shipmentApi.patchDueDate).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '2026/02/28' } });
    fireEvent.blur(input);
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(shipmentApi.patchDueDate).toHaveBeenCalledWith(7, '2026-02-28'));
  });
});

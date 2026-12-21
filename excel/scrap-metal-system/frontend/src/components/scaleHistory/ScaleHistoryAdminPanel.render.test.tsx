// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scaleHistoryApi } from '../../api/scaleHistory';
import { confirmWordTyped } from '../../utils/scaleHistoryQuery';
import ScaleHistoryAdminPanel from './ScaleHistoryAdminPanel';

vi.mock('../../api/scaleHistory', () => ({
  scaleHistoryApi: {
    settings: vi.fn(async () => ({ retentionMonths: null })),
    purges: vi.fn(async () => []),
    purgePreview: vi.fn(async () => 1234),
    purge: vi.fn(async () => ({ events: 1234, spans: 0 })),
  },
}));

afterEach(cleanup);

describe('大秤履歴の削除は言葉を打ってから（裁定 247）', () => {
  it('言葉が合うまで押せない・合えば消せる・やり直すと空から', async () => {
    render(<ScaleHistoryAdminPanel today="2026-10-24" recordStart="2026-10-01" onClose={() => {}} onChanged={() => {}} />);
    const next = () => screen.getByRole('button', { name: '削除へ進む' }) as HTMLButtonElement;
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    const go = () => screen.getByRole('button', { name: '1,234 件を削除する' }) as HTMLButtonElement;
    const box = () => screen.getByRole('textbox') as HTMLInputElement;
    expect(go().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: '123 件を削除' } });
    expect(go().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: '1234件を削除' } });
    expect(go().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    fireEvent.click(next());
    expect(box().value).toBe('');
    fireEvent.change(box(), { target: { value: '１２３４ 件を削除' } });
    fireEvent.click(go());
    await waitFor(() => expect(scaleHistoryApi.purge).toHaveBeenCalledTimes(1));
  });

  it('空の言葉では通さない', () => {
    expect(confirmWordTyped('', '')).toBe(false);
    expect(confirmWordTyped('delete 1,234', 'Delete 1234')).toBe(true);
  });
});

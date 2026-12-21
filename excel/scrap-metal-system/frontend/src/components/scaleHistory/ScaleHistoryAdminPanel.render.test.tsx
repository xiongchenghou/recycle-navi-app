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
    const next = () => screen.getByRole('button', { name: '继续删除' }) as HTMLButtonElement;
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    const go = () => screen.getByRole('button', { name: '删除 1,234 笔' }) as HTMLButtonElement;
    const box = () => screen.getByRole('textbox') as HTMLInputElement;
    expect(go().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: '删除 123 笔' } });
    expect(go().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: '删除1234笔' } });
    expect(go().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(next());
    expect(box().value).toBe('');
    fireEvent.change(box(), { target: { value: '删除 １２３４ 笔' } });
    fireEvent.click(go());
    await waitFor(() => expect(scaleHistoryApi.purge).toHaveBeenCalledTimes(1));
  });

  it('空の言葉では通さない', () => {
    expect(confirmWordTyped('', '')).toBe(false);
    expect(confirmWordTyped('delete 1,234', 'Delete 1234')).toBe(true);
  });
});

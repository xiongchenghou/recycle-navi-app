// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    expect(vi.mocked(scaleHistoryApi.purge).mock.calls[0][2]).toBe(1234);
  });

  it('確かめた後に件数が変わっていたら（409）、今の件数で打ち直しになる', async () => {
    vi.mocked(scaleHistoryApi.purge).mockClear();
    vi.mocked(scaleHistoryApi.purge).mockRejectedValueOnce({ response: { status: 409 } });
    render(<ScaleHistoryAdminPanel today="2026-10-24" recordStart="2026-10-01" onClose={() => {}} onChanged={() => {}} />);
    const next = () => screen.getByRole('button', { name: '继续删除' }) as HTMLButtonElement;
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '删除 1234 笔' } });
    vi.mocked(scaleHistoryApi.purgePreview).mockResolvedValueOnce(1235);
    fireEvent.click(screen.getByRole('button', { name: '删除 1,234 笔' }));
    const go = await screen.findByRole('button', { name: '删除 1,235 笔' }) as HTMLButtonElement;
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(go.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('笔数变了');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '删除 1235 笔' } });
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(vi.mocked(scaleHistoryApi.purge).mock.calls.map((c) => c[2])).toEqual([1234, 1235]));
  });

  it('消せなかったら、その場で言う', async () => {
    vi.mocked(scaleHistoryApi.purge).mockRejectedValueOnce(new Error('x'));
    render(<ScaleHistoryAdminPanel today="2026-10-24" recordStart="2026-10-01" onClose={() => {}} onChanged={() => {}} />);
    const next = () => screen.getByRole('button', { name: '继续删除' }) as HTMLButtonElement;
    await waitFor(() => expect(next().disabled).toBe(false));
    fireEvent.click(next());
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '删除 1234 笔' } });
    fireEvent.click(screen.getByRole('button', { name: '删除 1,234 笔' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('没做成，请再试一次'));
  });

  it('削除の記録が遅れて届いても、件数を数え直さず「継続」が押せるまま', async () => {
    let arrive: (v: []) => void = () => {};
    vi.mocked(scaleHistoryApi.purges).mockReturnValueOnce(new Promise((r) => { arrive = r; }));
    vi.mocked(scaleHistoryApi.purgePreview).mockClear();
    render(<ScaleHistoryAdminPanel today="2026-10-24" recordStart="2026-10-01" onClose={() => {}} onChanged={() => {}} />);
    const next = () => screen.getByRole('button', { name: '继续删除' }) as HTMLButtonElement;
    await waitFor(() => expect(next().disabled).toBe(false));
    await act(async () => { arrive([]); });
    expect(scaleHistoryApi.purgePreview).toHaveBeenCalledTimes(1);
  });

  it('空の言葉では通さない', () => {
    expect(confirmWordTyped('', '')).toBe(false);
    expect(confirmWordTyped('delete 1,234', 'Delete 1234')).toBe(true);
  });
});

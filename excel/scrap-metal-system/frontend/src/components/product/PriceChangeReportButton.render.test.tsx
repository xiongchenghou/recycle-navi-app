// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceChangeReportButton from './PriceChangeReportButton';
import { useLayoutStore } from '../../stores/useLayoutStore';

const api = vi.hoisted(() => ({
  getPriceChangeReportSummary: vi.fn(),
  getPriceChangeReportPdf: vi.fn(),
}));
const printing = vi.hoisted(() => ({ printPriceChangeReport: vi.fn() }));

vi.mock('../../api/products', () => ({ productApi: api }));
vi.mock('../../utils/printPdf', () => printing);
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  printing.printPriceChangeReport.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('本日の改価を印刷ボタン', () => {
  it('値段を直していない日はボタンそのものが出ない（押せば空の紙、を作らない）', async () => {
    api.getPriceChangeReportSummary.mockResolvedValue({ data: { date: '2026-08-31', changeCount: 0 } });

    render(<PriceChangeReportButton />);

    await waitFor(() => expect(api.getPriceChangeReportSummary).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('直した日は件数つきで出る', async () => {
    api.getPriceChangeReportSummary.mockResolvedValue({ data: { date: '2026-08-31', changeCount: 3 } });

    render(<PriceChangeReportButton />);

    expect(await screen.findByRole('button', { name: '本日の改価を印刷（3件）' })).toBeTruthy();
  });

  it('件数が取れないときも出さない（押させて 404 を見せない）', async () => {
    api.getPriceChangeReportSummary.mockRejectedValue(new Error('network'));

    render(<PriceChangeReportButton />);

    await waitFor(() => expect(api.getPriceChangeReportSummary).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('refreshKey が変わると件数を取り直す（保存直後に増えた分を反映）', async () => {
    api.getPriceChangeReportSummary.mockResolvedValue({ data: { date: '2026-08-31', changeCount: 1 } });
    const { rerender } = render(<PriceChangeReportButton refreshKey={['a']} />);
    await waitFor(() => expect(api.getPriceChangeReportSummary).toHaveBeenCalledTimes(1));

    rerender(<PriceChangeReportButton refreshKey={['b']} />);

    await waitFor(() => expect(api.getPriceChangeReportSummary).toHaveBeenCalledTimes(2));
  });
});

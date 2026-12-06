// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import * as api from '../../api/pcTrace';
import PcTracePanel from './PcTracePanel';
import { useLayoutStore } from '../../stores/useLayoutStore';

const settings = (p: Partial<api.PcTraceSettingsFull> = {}): api.PcTraceSettingsFull => ({
  enabled: true, retentionDays: 90, updatedAt: '2026-10-22T09:30:00', updatedBy: 'admin', ...p,
});

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('会社設定「開単の操作記録」', () => {
  it('切り替えると {enabled:false, retentionDays:90} を PUT する', async () => {
    vi.spyOn(api, 'getPcTraceSettingsFull').mockResolvedValue(settings());
    const put = vi.spyOn(api, 'putPcTraceSettings').mockResolvedValue(settings({ enabled: false }));
    render(<PcTracePanel />);
    const sw = (await screen.findByTestId('pc-trace-enabled')) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    expect(screen.getByTestId('pc-trace-retention').textContent).toContain('90');
    fireEvent.click(sw);
    await waitFor(() => expect(put).toHaveBeenCalledWith({ enabled: false, retentionDays: 90 }));
    await waitFor(() => expect((screen.getByTestId('pc-trace-enabled') as HTMLInputElement).checked).toBe(false));
  });
  it('PUT が失敗したらエラーを出し、開関は元の「開」へ戻る', async () => {
    vi.spyOn(api, 'getPcTraceSettingsFull').mockResolvedValue(settings());
    vi.spyOn(api, 'putPcTraceSettings').mockRejectedValue(new Error('boom'));
    const err = vi.spyOn(toast, 'error').mockImplementation(() => '');
    render(<PcTracePanel />);
    const sw = (await screen.findByTestId('pc-trace-enabled')) as HTMLInputElement;
    fireEvent.click(sw);
    await waitFor(() => expect(err).toHaveBeenCalled());
    await waitFor(() => expect((screen.getByTestId('pc-trace-enabled') as HTMLInputElement).checked).toBe(true));
  });
  it('最後に直した人と時刻を出す', async () => {
    vi.spyOn(api, 'getPcTraceSettingsFull').mockResolvedValue(settings());
    render(<PcTracePanel />);
    expect((await screen.findByTestId('pc-trace-updated')).textContent).toContain('admin');
    expect(screen.getByTestId('pc-trace-updated').textContent).toContain('2026-10-22 09:30');
  });
});

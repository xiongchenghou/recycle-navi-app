// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from '../../api/counterScreen';
import CounterScreenRecordingPanel from './CounterScreenRecordingPanel';
import { useLayoutStore } from '../../stores/useLayoutStore';

const GB = 1024 ** 3;
const status = (p: Partial<api.ScreenStatus>): api.ScreenStatus => ({
  state: 'RECORDING', enabled: true, usedBytes: 0.42 * GB, quotaBytes: 2 * GB, percent: 21, warn: false, retentionHours: 48, ...p,
});

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('会社設定「OCR 画面の録画」', () => {
  it('使用量を出し、開関はその場で保存する', async () => {
    vi.spyOn(api, 'fetchScreenStatus').mockResolvedValue(status({}));
    const put = vi.spyOn(api, 'updateScreenSettings').mockResolvedValue(status({ enabled: false, state: 'DISABLED' }));
    render(<CounterScreenRecordingPanel />);
    expect((await screen.findByTestId('counter-screen-usage')).textContent).toContain('0.42 GB / 2.00 GB（21%）');
    fireEvent.click(screen.getByTestId('counter-screen-enabled'));
    await waitFor(() => expect(put).toHaveBeenCalledWith(false, 2 * GB));
    await waitFor(() => expect(screen.getByTestId('counter-screen-state').textContent).toBe('録画停止中（管理者）・画面の観覧は続きます'));
  });
  it('容量は「保存」を押すまで効かない・範囲外は押せない', async () => {
    vi.spyOn(api, 'fetchScreenStatus').mockResolvedValue(status({}));
    const put = vi.spyOn(api, 'updateScreenSettings').mockResolvedValue(status({ quotaBytes: 5 * GB }));
    render(<CounterScreenRecordingPanel />);
    const input = await screen.findByTestId('counter-screen-quota');
    const save = screen.getByTestId('counter-screen-quota-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '200' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '5' } });
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(put).toHaveBeenCalledWith(true, 5 * GB));
  });
  it('削除は二度確認してから', async () => {
    vi.spyOn(api, 'fetchScreenStatus').mockResolvedValue(status({}));
    const purge = vi.spyOn(api, 'purgeScreenRecordings').mockResolvedValue({ deletedBytes: GB, status: status({ usedBytes: 0, percent: 0 }) });
    render(<CounterScreenRecordingPanel />);
    fireEvent.click(await screen.findByTestId('counter-screen-purge'));
    expect(purge).not.toHaveBeenCalled();
    expect(screen.getByText(/元に戻せません/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '削除する' }));
    await waitFor(() => expect(purge).toHaveBeenCalledTimes(1));
  });
});

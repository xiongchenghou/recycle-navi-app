// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { companySettingsApi, type YardPlateReaderConfig } from '../../api/companySettings';
import { useLayoutStore } from '../../stores/useLayoutStore';
import YardPlateReaderPanel from './YardPlateReaderPanel';

vi.mock('../../api/companySettings', () => ({
  companySettingsApi: {
    getYardPlateReader: vi.fn(),
    saveYardPlateReader: vi.fn(),
  },
}));

const getConfig = vi.mocked(companySettingsApi.getYardPlateReader);
const saveConfig = vi.mocked(companySettingsApi.saveYardPlateReader);

function config(overrides: Partial<YardPlateReaderConfig> = {}): YardPlateReaderConfig {
  return {
    model: null,
    effectiveModel: 'claude-sonnet-5-5',
    choices: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    configured: true,
    updatedAt: null,
    updatedBy: null,
    ...overrides,
  };
}

describe('YardPlateReaderPanel（V234・看车牌のモデル）', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    useLayoutStore.setState({ locale: 'ja-JP' });
    getConfig.mockResolvedValue({ data: config() } as never);
    saveConfig.mockResolvedValue({
      data: config({ model: 'claude-haiku-5-5', effectiveModel: 'claude-haiku-5-5',
        updatedAt: '2026-12-05T10:12:00', updatedBy: 'admin' }),
    } as never);
  });

  it('いま使っているモデル（既定でも）に印が付き、誰も切り替えていないと出る', async () => {
    render(<YardPlateReaderPanel />);
    expect((await screen.findByRole('status')).textContent).toContain('現在：Claude Sonnet');
    expect(screen.getByTestId('plate-reader-sonnet').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('初期値（まだ誰も切り替えていません）')).toBeTruthy();
  });

  it('「現在：」の札は折り返さず幅が一定＝切り替えても見出しの高さが変わらない（裁定 111・2026-12-05 実機で Sonnet にすると 2 行になり下が押し下がった）', async () => {
    render(<YardPlateReaderPanel />);
    const pill = await screen.findByTestId('current-pill');
    const cls = pill.className.split(/\s+/);
    expect(cls).toContain('whitespace-nowrap');
    expect(cls).toContain('shrink-0');
    expect(cls.some((c) => /^sm:w-\d+$/.test(c))).toBe(true);
    expect(pill.parentElement?.firstElementChild?.className ?? '').toContain('min-w-0');
  });

  it('Google Cloud Vision は「試験中」で押せない', async () => {
    render(<YardPlateReaderPanel />);
    await screen.findByRole('status');
    const vision = screen.getByTestId('plate-reader-vision') as HTMLButtonElement;
    expect(vision.disabled).toBe(true);
    expect(vision.textContent).toContain('試験中');
    fireEvent.click(vision);
    expect(vision.getAttribute('aria-checked')).toBe('false');
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Haiku を選んで保存すると後端へ名前を送り、切り替えた人と時刻が出る', async () => {
    render(<YardPlateReaderPanel />);
    await screen.findByRole('status');
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByTestId('plate-reader-haiku'));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(saveConfig).toHaveBeenCalledWith({ model: 'claude-haiku-5-5' }));
    expect(await screen.findByText('最後に切り替えた人：admin（2026-12-05 10:12）')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('現在：Claude Haiku');
  });

  it('キャンセルで選び直しを捨てる', async () => {
    render(<YardPlateReaderPanel />);
    await screen.findByRole('status');
    fireEvent.click(screen.getByTestId('plate-reader-haiku'));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByTestId('plate-reader-sonnet').getAttribute('aria-checked')).toBe('true');
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it('鍵が無ければ一言出す・読めなければ読み直しの釦', async () => {
    getConfig.mockResolvedValueOnce({ data: config({ configured: false }) } as never);
    render(<YardPlateReaderPanel />);
    expect((await screen.findByRole('note')).textContent).toContain('鍵が未設定');
    cleanup();

    getConfig.mockRejectedValueOnce(new Error('down'));
    render(<YardPlateReaderPanel />);
    expect((await screen.findByRole('alert')).textContent).toContain('読めませんでした');
    expect(screen.getByRole('button', { name: '読み直す' })).toBeTruthy();
  });
});

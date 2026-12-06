// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';

const listFailed = vi.hoisted(() => vi.fn());

vi.mock('../api/printTasks', () => ({
  printTaskApi: { listFailed, close: vi.fn() },
}));
vi.mock('../api/slips', () => ({ slipApi: { printResult: vi.fn() } }));

import PrintTaskQueuePanel from './PrintTaskQueuePanel';

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'zh-CN' });
  listFailed.mockResolvedValue({
    data: [{
      id: 4,
      slipId: 91,
      slipNo: 9001,
      status: 'FAILED',
      failureReason: 'プリンター応答なし',
      operatorName: '田中',
      createdAt: '2026-09-07T09:00:00+09:00',
    }],
  });
});

afterEach(() => cleanup());

describe('PrintTaskQueuePanel multilingual rendering', () => {
  it('language changes update controls while keeping server data and do not refetch tasks', async () => {
    render(<PrintTaskQueuePanel refreshSignal={0} />);
    expect(await screen.findByRole('columnheader', { name: '失败原因' })).toBeTruthy();
    expect(screen.getByText('プリンター応答なし')).toBeTruthy();
    expect(listFailed).toHaveBeenCalledTimes(1);

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByRole('columnheader', { name: 'Failure reason' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reprint' })).toBeTruthy();
    expect(screen.getByText('プリンター応答なし')).toBeTruthy();
    expect(listFailed).toHaveBeenCalledTimes(1);
  });
});

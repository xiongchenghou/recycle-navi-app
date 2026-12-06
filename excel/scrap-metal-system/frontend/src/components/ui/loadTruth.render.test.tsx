// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isQuietReadFailure } from '../../api/client';
import PrintTaskQueuePanel from '../PrintTaskQueuePanel';
import SummaryCards from '../receivables/SummaryCards';
import { jstClock } from '../../utils/staleTime';
import StaleNotice from './StaleNotice';
import UnknownValue from './UnknownValue';

const api = vi.hoisted(() => ({ listFailed: vi.fn() }));
vi.mock('../../api/printTasks', () => ({ printTaskApi: { listFailed: api.listFailed } }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function err(status?: number, code?: string) {
  const res = status ? { status, data: {}, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } } : undefined;
  return new AxiosError('x', code, undefined, undefined, res);
}

describe('isQuietReadFailure', () => {
  it('🔴 黙ってよいのは 404 と 403 だけ。500・断線・時間切れは言う', () => {
    expect(isQuietReadFailure(err(404))).toBe(true);
    expect(isQuietReadFailure(err(403))).toBe(true);
    expect(isQuietReadFailure(err(500))).toBe(false);
    expect(isQuietReadFailure(err(undefined, 'ERR_NETWORK'))).toBe(false);
    expect(isQuietReadFailure(new Error('check timeout'))).toBe(false);
  });
});

describe('読めなかった値', () => {
  it('🔴 KPI は ¥0 と言わず「¥—」', () => {
    render(<SummaryCards kpi={null} unallocated={null} loading={false} failed onGoOverdue={() => {}} onGoUnallocated={() => {}} />);
    expect(document.querySelectorAll('[data-unknown-value]')).toHaveLength(4);
    expect(document.body.textContent).not.toContain('¥0');
  });
  it('読めていれば 0 は 0 のまま', () => {
    render(<SummaryCards kpi={{ openTotal: 0, openCount: 0, overdueAmount: 0, overdueCount: 0, monthDueAmount: 0, monthDueCount: 0 } as never} unallocated={{ amount: 0, count: 0 }} loading={false} onGoOverdue={() => {}} onGoUnallocated={() => {}} />);
    expect(document.querySelectorAll('[data-unknown-value]')).toHaveLength(0);
    expect(document.body.textContent).toContain('¥0');
  });
  it('幅を取り、悬停で理由を言う', () => {
    render(<UnknownValue unit="件" />);
    const el = document.querySelector('[data-unknown-value]') as HTMLElement;
    expect(el.textContent).toBe('— 件');
    expect(el.className).toContain('min-w-[5.5em]');
    expect(el.title).not.toBe('');
  });
});

describe('StaleNotice', () => {
  it('🔴 時刻は端末の時区に関わらず日本時間', () => {
    expect(jstClock(new Date('2026-11-06T01:42:00Z'))).toBe('10:42');
  });
  it('出す条件が無ければ何も出さず、出たら再試行できる', () => {
    const retry = vi.fn();
    const { rerender } = render(<StaleNotice show={false} onRetry={retry} testId="s" />);
    expect(screen.queryByTestId('s')).toBeNull();
    rerender(<StaleNotice show at={new Date('2026-11-06T01:42:00Z')} onRetry={retry} testId="s" />);
    expect(screen.getByTestId('s').textContent).toContain('10:42');
    fireEvent.click(screen.getByTestId('s').querySelector('[role="alert"] button') as HTMLElement);
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('補打キュー', () => {
  const TASK = { id: 1, slipId: 1, slipNo: 'A1', customerName: '架空', errorMessage: 'x', createdAt: '2026-11-06T10:00:00' };
  it('🔴 最初から読めないときは「失敗なし」と言わず、再読み込みを出す', async () => {
    api.listFailed.mockRejectedValueOnce(err(500)).mockResolvedValueOnce({ data: [] });
    render(<PrintTaskQueuePanel refreshSignal={0} />);
    const panel = await screen.findByTestId('print-queue-load-failed');
    fireEvent.click(panel.querySelector('button') as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('print-queue-load-failed')).toBeNull());
    expect(api.listFailed).toHaveBeenCalledTimes(2);
  });
  it('🔴 読み直しの失敗で今の行を消さない', async () => {
    api.listFailed.mockResolvedValueOnce({ data: [TASK] }).mockRejectedValueOnce(err(500));
    const { rerender } = render(<PrintTaskQueuePanel refreshSignal={0} />);
    await screen.findByText('JW-A1');
    rerender(<PrintTaskQueuePanel refreshSignal={1} />);
    await screen.findByTestId('print-queue-stale');
    expect(screen.getByText('JW-A1')).toBeTruthy();
  });
});

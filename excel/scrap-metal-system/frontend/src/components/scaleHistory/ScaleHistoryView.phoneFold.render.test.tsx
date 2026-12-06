// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 手機の按时间にも畳みの知らせと「显示」を出す（裁定 347〔仮番〕「默认收起可展开」・#1941 Codex P2）。
 * 手機は PC の帯（予約席）を描かないので、ここが無いと手機には畳んだ読みを見る手が 1 つも無かった
 * （快捷键の「全部称重」は手機では押せない）。
 */
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));

vi.mock('../../api/scaleHistory', () => {
  const day = '2026-12-05';
  const trust = { today: day, recordStart: '2026-11-01', lastSync: `${day}T10:00:00`, pending: 0, agentKnown: true, connected: true, liveValue: 0, days: [] };
  const r = (id: number, kind: 'STABLE' | 'PEAK', value: number, hms: string, extra: Record<string, unknown> = {}) => ({
    id, kind, value, tripStartedAt: `${day}T${hms}`, startedAt: `${day}T${hms}`, endedAt: `${day}T${hms.slice(0, 6)}59`, status: 'UNUSED', ...extra,
  });
  // 出す 3 つ（重い・伝票が採った軽い・車牌が挂かった軽い）と畳む 3 つ（軽い・止まらない・待読の軽い）
  const rows = [
    r(106, 'STABLE', 650, '15:00:10', { cam: { state: 'UNREAD' } }),
    r(105, 'STABLE', 210, '14:00:10', { cam: { state: 'SOLID', plateNo: '5555', source: 'F8' } }),
    r(104, 'STABLE', 420, '13:00:10', { status: 'USED', slipNo: 90050, slipId: 50, plate: '6666' }),
    r(103, 'PEAK', 5100, '12:30:10'),
    r(102, 'STABLE', 310, '12:00:10'),
    r(101, 'STABLE', 9300, '11:30:10'),
  ];
  const res = { rows, total: rows.length, nearRows: [], nearTotal: 0, all: rows.length, unused: 5, peak: 1, byDay: [{ day, all: rows.length, unused: 5, peak: 1 }] };
  const td = { day, trips: [], unslipped: [] };
  return {
    scaleHistoryApi: {
      trust: vi.fn(async () => trust),
      day: vi.fn(async () => rows),
      trucks: vi.fn(async () => td),
      trucksRange: vi.fn(async (from: string, to: string) => ({ from, to, days: [td] })),
      search: vi.fn(async () => res),
      searchUpTo: vi.fn(async () => res),
      gaps: vi.fn(async () => ({})),
      byPlate: vi.fn(async () => ({ lines: [], total: 0, days: [] })),
      byCamPlate: vi.fn(async () => []),
      bySlip: vi.fn(async () => ({ found: false })),
    },
  };
});

import ScaleHistoryView from './ScaleHistoryView';

beforeEach(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* 使えない端末 */ } });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const weights = (c: HTMLElement, sel = '.shv-row') => [...c.querySelectorAll(`${sel} .shv-w`)].map((e) => e.textContent?.replace('kg', ''));

describe('手機の按时间: 畳んだ読数の知らせと「显示」（裁定 347〔仮番〕）', () => {
  it('一覧の頭の 1 行に畳んだ数と「显示」。押すと残りを灰色で出し、「只看称重」で戻す。按车看には出さない', async () => {
    const { container } = render(<ScaleHistoryView isAdmin={false} onBack={() => {}} />);
    await settle();
    expect(container.querySelector('.shv-ph')).not.toBeNull();
    expect(screen.queryByTestId('shv-fold')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: /^按时间/ })[0]);
    await settle();
    expect(weights(container)).toEqual(['210', '420', '9,300']);
    const slot = screen.getByTestId('shv-fold');
    // 一覧の中の先頭（外の物を動かさない）
    expect(container.querySelector('.shv-list')?.firstElementChild).toBe(slot);
    expect(slot.textContent).toContain('另有 3 笔没停稳/人走过的读数藏着');

    fireEvent.click(within(slot).getByRole('button', { name: '显示' }));
    await settle();
    expect(weights(container)).toEqual(['650', '210', '420', '〜5,100', '310', '9,300']);
    expect(weights(container, '.shv-row.dm')).toEqual(['650', '〜5,100', '310']);
    expect(screen.getByTestId('shv-fold').textContent).toContain('全部读数 6 笔');

    fireEvent.click(within(screen.getByTestId('shv-fold')).getByRole('button', { name: '只看称重' }));
    await settle();
    expect(weights(container)).toEqual(['210', '420', '9,300']);
    expect(container.querySelector('.shv-row.dm')).toBeNull();
  });
});

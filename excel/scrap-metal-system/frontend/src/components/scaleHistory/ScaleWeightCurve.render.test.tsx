// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../../api/scaleHistory', () => ({ scaleHistoryApi: { curve: vi.fn() } }));
import { scaleHistoryApi, type ScaleHistoryCurve, type ScaleHistoryRow } from '../../api/scaleHistory';
import ScaleWeightCurve from './ScaleWeightCurve';

const api = vi.mocked(scaleHistoryApi.curve);
const row = (id: number, extra: Partial<ScaleHistoryRow> = {}): ScaleHistoryRow => ({
  id, kind: 'STABLE', value: 6750, tripStartedAt: '2026-12-21T10:12:04', startedAt: '2026-12-21T10:12:08', endedAt: '2026-12-21T10:14:00', status: 'USED', curve: true, ...extra,
});
const curve: ScaleHistoryCurve = { startedAt: '2026-12-21T10:12:04.120', endedAt: '2026-12-21T10:15:04', points: [[0, 3000], [4000, 6750], [170000, 0]], holds: [{ fromMs: 4000, toMs: 160000 }], atMs: 4000 };
const t = ((k: string) => k) as never;
const settle = () => act(async () => { await Promise.resolve(); });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('在る読数は曲線・帯・丸・時刻を描く', async () => {
  api.mockResolvedValue(curve);
  const { container } = render(<ScaleWeightCurve row={row(1)} t={t} />);
  await settle();
  expect(container.querySelectorAll('svg polyline, svg rect, svg circle')).toHaveLength(3);
  expect(container.textContent).toContain('10:12:04');
  expect(container.textContent).toContain('10:15:04');
  expect(container.textContent).toContain('scaleHistory.curve.legend');
});

it('無い読数は取りに行かず「ありません」・まだ秤の上なら「計量中」', () => {
  const { container, rerender } = render(<ScaleWeightCurve row={row(1, { curve: null })} t={t} />);
  expect(container.textContent).toContain('scaleHistory.curve.noneNote');
  rerender(<ScaleWeightCurve row={row(2, { curve: undefined, endedAt: null })} t={t} />);
  expect(container.textContent).toContain('scaleHistory.curve.onScale');
  expect(container.textContent).not.toContain('scaleHistory.curve.none');
  expect(api).not.toHaveBeenCalled();
});

it('今日の読数でまだ無ければ「0 に戻ってから出ます」（2026-12-22 本番: 470 kg のまま戻らない間、残し始める前と書いていた）', () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T15:30:00Z') }); // JST 12-22 00:30
  try {
    const { container, rerender } = render(<ScaleWeightCurve row={row(1, { curve: null, startedAt: '2026-12-22T00:10:00' })} t={t} />);
    expect(container.textContent).toContain('scaleHistory.curve.notYet');
    expect(container.textContent).not.toContain('scaleHistory.curve.none');
    rerender(<ScaleWeightCurve row={row(2, { curve: null })} t={t} />); // 12-21
    expect(container.textContent).toContain('scaleHistory.curve.noneNote');
  } finally { vi.useRealTimers(); }
});

it('待つ間と失敗は絵と同じ枠・別の行へ移ったら前の絵を残さない', async () => {
  api.mockResolvedValueOnce(curve).mockRejectedValueOnce(new Error('down'));
  const { container, rerender } = render(<ScaleWeightCurve row={row(1)} t={t} />);
  expect(container.querySelector('.shv-cvb')?.textContent).toBe('scaleHistory.curve.loading');
  await settle();
  rerender(<ScaleWeightCurve row={row(2)} t={t} />);
  expect(container.querySelector('svg')).toBeNull();
  await settle();
  expect(container.querySelector('.shv-cvb')?.textContent).toBe('scaleHistory.curve.failed');
});

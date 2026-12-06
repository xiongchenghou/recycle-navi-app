import { describe, expect, it } from 'vitest';
import { buildReportUrl, readReportLinkParams } from './reportLinks';

const defaults = { today: '2026-11-10', monthStart: '2026-11-01' };
const read = (q: string) => readReportLinkParams(new URLSearchParams(q), defaults);

describe('ホーム「詳しく」→ 統計レポートの入口', () => {
  it('選んだ期間のまま往復できる', () => {
    const url = buildReportUrl('customer', { from: '2026-11-03', to: '2026-11-09' });
    expect(url).toBe('/reports?tab=customer&from=2026-11-03&to=2026-11-09');
    const r = read(url.split('?')[1]);
    expect(r.tab).toBe('customer');
    expect(r.from).toBe('2026-11-03');
    expect(r.to).toBe('2026-11-09');
  });

  it('日別は期間の終わりの日・月別は期間の終わりの月', () => {
    const r = read('tab=monthly&from=2026-09-01&to=2026-10-15');
    expect(r.date).toBe('2026-10-15');
    expect(r.year).toBe(2026);
    expect(r.month).toBe(10);
  });

  it('全期間（from/to なし）・壊れた値は既定（今日・今月）へ落とす', () => {
    expect(buildReportUrl('daily', {})).toBe('/reports?tab=daily');
    const r = read('tab=evil&from=2026-1-1&to=<x>');
    expect(r).toEqual({ tab: 'daily', date: '2026-11-10', year: 2026, month: 11, from: '2026-11-01', to: '2026-11-10' });
  });
});

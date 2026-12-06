// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 大秤記録頁が取り入れ方（車が降りた後／安定前）を実際に画面へ出すこと（C2b・A #1590 変異 ③④⑤）。
 * 拼字は utils で試してあるが、画面がそれを呼ばなくなっても utils の試験は赤くならないので、ここで描画を守る。
 */
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

vi.mock('../../api/scaleHistory', () => {
  const day = '2026-11-11';
  const trust = { today: day, recordStart: day, lastSync: `${day}T10:00:00`, pending: 0, agentKnown: true, connected: true, liveValue: 0, days: [] };
  const row = { id: 501, kind: 'STABLE', value: 6170, tripStartedAt: `${day}T09:00:00`, startedAt: `${day}T09:00:05`, endedAt: `${day}T09:00:30`,
    status: 'USED', slipId: 31, slipNo: 90031, plate: '1234', field: 'gross', lineNo: 1, slipValue: 6170, takeMode: 'UNSTABLE' };
  const trip = { plate: '5678', slipNos: [90032], slipIds: [32], direction: 'IN', tripNo: 1, tripsOfPlate: 1,
    inAt: `${day}T10:00:00`, gross: 9000, grossHow: 'SCALE', grossTakeMode: 'JUST_LEFT', outAt: `${day}T10:20:00`, tare: 4000, tareHow: 'SCALE', net: 5000 };
  const res = { rows: [row], total: 1, nearRows: [], nearTotal: 0, all: 1, unused: 0, peak: 0, byDay: [{ day, all: 1, unused: 0, peak: 0 }] };
  return {
    scaleHistoryApi: {
      trust: vi.fn(async () => trust),
      day: vi.fn(async () => [row]),
      trucks: vi.fn(async () => ({ day, trips: [trip], unslipped: [] })),
      trucksRange: vi.fn(async (from: string, to: string) => ({ from, to, days: [{ day, trips: [trip], unslipped: [] }] })),
      search: vi.fn(async () => res),
      searchUpTo: vi.fn(async () => res),
      gaps: vi.fn(async () => ({})),
      byPlate: vi.fn(async () => ({ lines: [], total: 0, days: [] })),
      byCamPlate: vi.fn(async () => []),
      bySlip: vi.fn(async () => ({ found: true, slipNo: 100033, day, plate: '4321', lines: [{ slipId: 33, slipNo: 100033, at: `${day}T11:00:00`, plate: '4321', lineNo: 1,
        gross: { value: 7000, how: 'SCALE', readingId: null, readingValue: 7000, readingAt: `${day}T11:00:00`, takeMode: 'UNSTABLE' },
        tare: { value: 3000, how: 'TYPED' } }], readings: [] })),
    },
  };
});

import ScaleHistoryView from './ScaleHistoryView';

afterEach(() => { cleanup(); });

async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function mount() {
  const view = render(<ScaleHistoryView isAdmin={false} onBack={() => {}} />);
  await settle();
  return view;
}

describe('大秤記録頁・取り入れ方を画面に出す', () => {
  it('時刻順の行: 状態の後ろに「未判稳时取入」', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /^按时间/ }));
    await settle();
    expect(screen.getByText('写进了总重量 · 未判稳时取入')).toBeTruthy();
  });

  it('車ごとの出来事（条件つきの時刻順）: どの格の後ろに「车下秤后取入」・取り入れ方の無い格には付かない', async () => {
    const { container } = await mount();
    fireEvent.click(screen.getByRole('button', { name: /^按时间/ }));
    await settle();
    // 状態の 5 釦は「更多 ▾」の中（裁定 347〔仮番〕）
    fireEvent.click(screen.getByRole('button', { name: /^更多/ }));
    fireEvent.click(screen.getByRole('button', { name: /^和单子一致/ }));
    await settle();
    const hows = [...container.querySelectorAll('.shv-er .hw')].map((e) => e.textContent);
    expect(hows).toContain('写进了总重 · 车下秤后取入');
    expect(hows).toContain('写进了空车');
  });

  it('伝票の明細: 秤の格の説明の後ろに「未判稳时取入」・手打ちの格には付かない', async () => {
    const { container } = await mount();
    fireEvent.change(container.querySelector('.shv-q') as HTMLInputElement, { target: { value: '100033' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    const text = container.textContent ?? '';
    expect(text).toMatch(/和秤记录一致\s*· 未判稳时取入皮重/);
    expect(text).not.toMatch(/手打。没有同样数值的秤记录\s*·/);
  });
});

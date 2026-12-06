// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 大秤記録頁が「その時に秤の上にいたとカメラが見た車」を画面へ出すこと（大王 2026-11-24）。
 * 判定は utils/scaleCamPlate.ts で試してあるが、画面が呼ばなくなっても utils の試験は赤くならないので、ここで描画を守る。
 */
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

vi.mock('../../api/scaleHistory', () => {
  const day = '2026-11-24';
  const trust = { today: day, recordStart: day, lastSync: `${day}T10:00:00`, pending: 0, agentKnown: true, connected: true, liveValue: 0, days: [] };
  const ok = { plate: '1111', slipNos: [90041], slipIds: [41], direction: 'IN', tripNo: 1, tripsOfPlate: 1,
    inAt: `${day}T09:00:00`, gross: 9000, grossHow: 'SCALE', outAt: `${day}T09:20:00`, tare: 4000, tareHow: 'SCALE', net: 5000,
    grossCam: { state: 'SOLID', plateNo: '1111' }, tareCam: { state: 'UNREAD' } };
  const diff = { plate: '2222', slipNos: [90042], slipIds: [42], direction: 'IN', tripNo: 1, tripsOfPlate: 1,
    inAt: `${day}T10:00:00`, gross: 8000, grossHow: 'SCALE', outAt: `${day}T10:20:00`, tare: 3000, tareHow: 'SCALE', net: 5000,
    grossCam: { state: 'SOLID', plateNo: '9876', region: '品川', classNo: '100', kana: 'あ' }, tareCam: { state: 'SOLID', plateNo: '9876' }, plateDiff: true };
  const loose = { id: 777, kind: 'STABLE', value: 6200, tripStartedAt: `${day}T11:00:00`, startedAt: `${day}T11:00:05`, endedAt: `${day}T11:00:40`,
    status: 'UNUSED', cam: { state: 'UNPLATED' } };
  const camOnly = { id: 888, kind: 'STABLE', value: 8000, tripStartedAt: `${day}T10:00:00`, startedAt: `${day}T10:00:10`, endedAt: `${day}T10:00:50`,
    status: 'USED', plate: '2222', slipNo: 90042, cam: { state: 'SOLID', plateNo: '9876' } };
  const res = { rows: [loose], total: 1, nearRows: [], nearTotal: 0, all: 1, unused: 1, peak: 0, byDay: [{ day, all: 1, unused: 1, peak: 0 }] };
  const td = { day, trips: [ok, diff], unslipped: [loose], plateDiff: 1 };
  return {
    scaleHistoryApi: {
      trust: vi.fn(async () => trust),
      day: vi.fn(async () => [loose]),
      trucks: vi.fn(async () => td),
      trucksRange: vi.fn(async (from: string, to: string) => ({ from, to, days: [td] })),
      search: vi.fn(async () => res),
      searchUpTo: vi.fn(async () => res),
      gaps: vi.fn(async () => ({})),
      byPlate: vi.fn(async () => ({ lines: [], total: 0, days: [] })),
      // 9876 はカメラだけが見た車番（伝票は 2222）。伝票の車番で探しても出ない読数
      byCamPlate: vi.fn(async (plate: number) => (plate === 9876 ? [camOnly] : [])),
      bySlip: vi.fn(async () => ({ found: false })),
    },
  };
});

import ScaleHistoryView from './ScaleHistoryView';

// 「接着上次」で前の試験の表示（按时间）と条件が戻らないよう、毎回まっさらな端末から始める
beforeEach(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* 使えない端末 */ } });
afterEach(() => { cleanup(); });

async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function mount() {
  const view = render(<ScaleHistoryView isAdmin={false} onBack={() => {}} />);
  await settle();
  return view;
}

describe('大秤記録頁・カメラが見た車番', () => {
  it('按车看の行: 「车牌（摄像头读的）」の列に読めた要素だけ・伝票と違う趟だけ橙の「对不上」・読めない状態も札（裁定 347〔仮番〕）', async () => {
    const { container } = await mount();
    const cell = (plate: string) => [...container.querySelectorAll('.shv-car')]
      .find((e) => e.querySelector('.shv-cpl')?.textContent?.startsWith(plate))?.querySelector('.shv-cc') as HTMLElement;
    const ok = cell('1111');
    const df = cell('2222');
    expect(ok.querySelector('.shv-plate .no')?.textContent).toBe('1111');
    expect(ok.querySelectorAll('.shv-plate .gap')).toHaveLength(3); // 地名・分類・かなは読めていない＝「·」
    expect(ok.querySelector('.shv-bad')).toBeNull();
    expect(df.querySelector('.shv-plate')?.textContent).toBe('品川100あ9876');
    expect(df.querySelector('.shv-bad')?.textContent).toBe('对不上');
    // 車に纏まらない読数は「没开单」で出る。読めない状態（板なし）は札のまま
    expect(container.querySelector('.shv-car .shv-cc .shv-cam')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^没开单/ }));
    await settle();
    expect([...container.querySelectorAll('.shv-car .shv-cc .shv-cam')].map((e) => e.textContent)).toContain('📷无车牌');
  });

  it('帯の「车牌和单子对不上」: 押すと違う趟だけ・もう一度で全部に戻る（更多を開かずに一押し）', async () => {
    const { container } = await mount();
    const plates = () => [...container.querySelectorAll('.shv-car .shv-cpl button')].map((e) => e.textContent);
    expect(plates()).toEqual(expect.arrayContaining(['1111', '2222']));
    fireEvent.click(screen.getByRole('button', { name: /^车牌和单子对不上/ }));
    await settle();
    expect(plates()).toEqual(['2222']);
    fireEvent.click(screen.getByRole('button', { name: /^全部称重/ }));
    await settle();
    expect(plates()).toEqual(expect.arrayContaining(['1111', '2222']));
  });

  it('按时间: 伝票の無い読数は車番の席にカメラの札（板なし＝叉車・台車）', async () => {
    const { container } = await mount();
    fireEvent.click(screen.getAllByRole('button', { name: /^按时间/ })[0]);
    await settle();
    expect([...container.querySelectorAll('.shv-c')].map((e) => e.textContent)).toContain('📷无车牌');
  });

  it('更多▾「摄像头车牌」: 对不上 1 を押すと違う趟だけ残り、条件の札が出る', async () => {
    const { container } = await mount();
    fireEvent.click(screen.getByRole('button', { name: /^更多/ }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '对不上 1' }));
    await settle();
    const plates = [...container.querySelectorAll('.shv-car .shv-cpl button')].map((e) => e.textContent);
    expect(plates).toEqual(['2222']);
    expect(container.querySelector('.shv-cond')?.textContent).toContain('摄像头车号对不上');
  });

  it('趟の詳細: 伝票の車番とカメラの車番を並べて言う・読数ごとの表に 📷', async () => {
    const { container } = await mount();
    const row = [...container.querySelectorAll('.shv-car')].find((e) => e.textContent?.includes('2222')) as HTMLElement;
    fireEvent.click(row);
    await settle();
    expect(container.textContent).toContain('单上车号 2222 ／ 摄像头看到 品川 100 あ 9876');
    expect([...container.querySelectorAll('.shv-rd td.cm')].map((e) => e.textContent)).toEqual(['📷9876', '📷9876']);
  });

  it('車番で探す: 伝票の車番では引けない、カメラだけが見た読数も出す（見出しつき）', async () => {
    const { container } = await mount();
    fireEvent.change(container.querySelector('.shv-q') as HTMLInputElement, { target: { value: '9876' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(container.textContent).toContain('摄像头看到 9876 的读数');
    expect(container.textContent).toContain('8,000');
  });
});

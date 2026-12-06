// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 手機の大秤履歴（大王 11-11「重要な記録が画面の下の一小区にしか出ない」・草稿 Vd13wZFUjh8moD9A5X9tP3 点頭）。
 * 一屏に記録を多く出すため、重量の梯子と読みの絞り込みは「重量 ▾」の下からの層、期間は「今天 ▾」の層、
 * 時間帯は既定で畳む。どれも機能は消さない（層を開けば同じ釦がある）。
 */
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));

const gapState = vi.hoisted(() => ({ on: false }));

vi.mock('../../api/scaleHistory', () => {
  const day = '2026-11-11';
  const trust = { today: day, recordStart: day, lastSync: `${day}T10:00:00`, pending: 0, agentKnown: true, connected: true, liveValue: 0, days: [] };
  const res = { rows: [], total: 0, nearRows: [], nearTotal: 0, all: 0, unused: 0, peak: 0, byDay: [] };
  return {
    scaleHistoryApi: {
      trust: vi.fn(async () => trust),
      day: vi.fn(async () => []),
      trucks: vi.fn(async () => ({ day, trips: [], unslipped: [] })),
      trucksRange: vi.fn(async (from: string, to: string) => ({ from, to, days: [] })),
      search: vi.fn(async () => res),
      searchUpTo: vi.fn(async () => res),
      gaps: vi.fn(async () => (gapState.on ? { [day]: [{ from: '10:00', to: '10:40', minutes: 40 }] } : {})),
      byPlate: vi.fn(async () => ({ lines: [], total: 0, days: [] })),
      byCamPlate: vi.fn(async () => []),
    },
  };
});

import ScaleHistoryView from './ScaleHistoryView';

afterEach(() => { cleanup(); gapState.on = false; });

async function mount(onBack: () => void = () => {}) {
  const view = render(<ScaleHistoryView isAdmin={false} onBack={onBack} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return view;
}

describe('大秤履歴・手機の頭は一屏に記録を残す', () => {
  it('重量の梯子・読みの絞り込み・期間の段は既定の画面に出さず、層を開くと出る', async () => {
    const { container } = await mount();
    expect(container.querySelector('.shv-tn')).toBeNull();
    expect(screen.queryByRole('button', { name: /^1t$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^昨天/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^重量 ▾/ }));
    expect(container.querySelector('.shv-phs .shv-tn')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^1t$/ })).toBeTruthy();
    expect(within(container.querySelector('.shv-phs') as HTMLElement).getByRole('button', { name: /^全部/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(container.querySelector('.shv-phs')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^今天 ▾/ }));
    expect(screen.getByRole('button', { name: /^昨天/ })).toBeTruthy();
  });

  it('時間帯は既定で畳み、押せば開く', async () => {
    const { container } = await mount();
    const strip = container.querySelector('.shv-tl') as HTMLElement;
    expect(strip.hidden).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /时间轴/ }));
    expect(strip.hidden).toBe(false);
  });

  it('確かさの一文は頭の点を押すと浮き層に出る（一行を常に取らない）', async () => {
    const { container } = await mount();
    expect(container.querySelector('.shv-tr')).toBeNull();
    fireEvent.click(container.querySelector('.shv-livebtn') as HTMLElement);
    expect(container.querySelector('.shv-trp .shv-trs')).not.toBeNull();
  });

  it('頂上の 2 つの数は頭の下の 1 行に常に置き、秤の点の「!」は席を常に取る（375px で横に溢れない・裁定 111）', async () => {
    const { container } = await mount();
    // 頭（題名＋秤の点）に並べると 375px で 39〜290px 横に溢れた（実ブラウザ実測）
    expect(container.querySelector('.shv-head .shv-top2')).toBeNull();
    const top2 = container.querySelector('.shv > .shv-top2');
    expect(top2?.previousElementSibling?.classList.contains('shv-head')).toBe(true);
    expect(top2?.querySelectorAll('.shv-tc')).toHaveLength(2);
    const btn = container.querySelector('.shv-livebtn') as HTMLElement;
    expect(btn.classList.contains('wn')).toBe(false);
    // 知らせが無い時も「!」の席は在る（見えないだけ）＝出た時に題名を押し縮めない
    expect(btn.querySelector('em.z')).not.toBeNull();
  });

  it('層を開いたまま Escape を押すと層だけ閉じ、大秤履歴は閉じない', async () => {
    const onBack = vi.fn();
    const { container } = await mount(onBack);
    fireEvent.click(screen.getByRole('button', { name: /^重量 ▾/ }));
    fireEvent.keyDown(container.querySelector('.shv') as HTMLElement, { key: 'Escape' });
    expect(container.querySelector('.shv-phs')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('検索中は要約の行が説明の行に替わり、記録の欠けの知らせは残る', async () => {
    gapState.on = true;
    const { container } = await mount();
    expect(container.querySelector('.shv-sum')).not.toBeNull();
    expect(container.querySelector('[data-testid="shv-gap-note"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^重量 ▾/ }));
    fireEvent.click(screen.getByRole('button', { name: /^2t$/ }));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(container.querySelector('.shv-sum')).toBeNull();
    expect(container.querySelector('.shv-hn')).not.toBeNull();
    expect(container.querySelector('[data-testid="shv-gap-note"]')?.textContent).toContain('没连上 1 次');
  });
});

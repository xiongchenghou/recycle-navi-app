// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 大秤記録頁の精簡（裁定 347〔仮番〕・D 稿 HAU5）を画面で守る。
 * 判断は utils（foldPlain・weighShown・dateButton・camSourceTag）で試してあるが、画面が呼ばなくなっても
 * utils の試験は赤くならないので、ここで「頂上の 2 つの数・畳み・F8／自動の札・証拠の畳み・日期▾・时间轴」を描画で釘を刺す。
 */
vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const DAY = '2026-12-05';

vi.mock('../../api/scaleHistory', () => {
  const day = '2026-12-05';
  const trust = { today: day, recordStart: '2026-11-01', lastSync: `${day}T10:00:00`, pending: 0, agentKnown: true, connected: true, liveValue: 0, days: [] };
  const trip = (plate: string, h: string, extra: Record<string, unknown>) => ({
    plate, slipNos: [Number(`9${plate}`)], slipIds: [Number(plate)], direction: 'IN', tripNo: 1, tripsOfPlate: 1,
    inAt: `${day}T${h}:00:00`, gross: 9000, grossHow: 'SCALE', outAt: `${day}T${h}:20:00`, tare: 4000, tareHow: 'SCALE', net: 5000, ...extra,
  });
  const trips = [
    // 店員が F8 で読んだ車番（伝票と同じ）
    trip('1111', '08', { grossCam: { state: 'SOLID', plateNo: '1111', source: 'F8', lookTakenAt: `${day}T08:00:03` } }),
    // 来場の自動読み・伝票と違う
    trip('2222', '09', { grossCam: { state: 'SOLID', plateNo: '9876', region: '品川', classNo: '100', kana: 'あ', source: 'YARD' }, plateDiff: true }),
    // 伝票の総重量を手で直した＝秤と对不上
    trip('3333', '10', { grossHow: 'EDITED', grossReading: 9100, mismatch: true }),
    // いつもの空車 4,200kg より 1,200kg 軽い
    trip('4444', '11', { tare: 3000, net: 6000, usualTare: 4200, lightTare: true }),
    // 看车牌の先読み＝自動
    trip('5555', '12', { grossCam: { state: 'SOLID', plateNo: '5555', source: 'PREFETCH' } }),
  ];
  const r = (id: number, kind: 'STABLE' | 'PEAK', value: number, hms: string, extra: Record<string, unknown> = {}) => ({
    id, kind, value, tripStartedAt: `${day}T${hms}`, startedAt: `${day}T${hms}`, endedAt: `${day}T${hms.slice(0, 6)}59`, status: 'UNUSED', ...extra,
  });
  // 按时间の読数: 出す 3 つ（重い・伝票が採った軽い・車牌が挂かった軽い）と畳む 3 つ（軽い・止まらない・待読の軽い）
  const rows = [
    r(106, 'STABLE', 650, '15:00:10', { cam: { state: 'UNREAD' } }),
    r(105, 'STABLE', 210, '14:00:10', { cam: { state: 'SOLID', plateNo: '5555', source: 'F8' } }),
    r(104, 'STABLE', 420, '13:00:10', { status: 'USED', slipNo: 90050, slipId: 50, plate: '6666' }),
    r(103, 'PEAK', 5100, '12:30:10'),
    r(102, 'STABLE', 310, '12:00:10'),
    r(101, 'STABLE', 9300, '11:30:10'),
  ];
  const res = { rows, total: rows.length, nearRows: [], nearTotal: 0, all: rows.length, unused: 5, peak: 1, byDay: [{ day, all: rows.length, unused: 5, peak: 1 }] };
  const td = { day, trips, unslipped: [], plateDiff: 1 };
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

import { scaleHistoryApi } from '../../api/scaleHistory';
import ScaleHistoryView from './ScaleHistoryView';

beforeEach(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* 使えない端末 */ } });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function mount() {
  const view = render(<ScaleHistoryView isAdmin={false} onBack={() => {}} />);
  await settle();
  return view;
}
const carPlates = (c: HTMLElement) => [...c.querySelectorAll('.shv-car .shv-cpl button')].map((e) => e.textContent);
const topBtn = (c: HTMLElement, label: RegExp) =>
  within(c.querySelector('.shv-top2') as HTMLElement).getByRole('button', { name: label });
const weights = (c: HTMLElement, sel = '.shv-row') => [...c.querySelectorAll(`${sel} .shv-w`)].map((e) => e.textContent?.replace('kg', ''));
async function toTime() {
  fireEvent.click(screen.getAllByRole('button', { name: /^按时间/ })[0]);
  await settle();
}

describe('大秤記録頁の精簡（裁定 347〔仮番〕）', () => {
  it('空のまま 0 に戻らない: 頭の行は幅が足りないと切れるので、押した小窓の頭に全文を出す。平常は出さない', async () => {
    const { container } = await mount();
    fireEvent.click(container.querySelector('.shv-tr')!);
    expect(container.querySelector('.shv-trp')).not.toBeNull();
    expect(container.querySelector('.shv-trp .shv-trs')).toBeNull();
    cleanup();
    const trust = await scaleHistoryApi.trust();
    vi.mocked(scaleHistoryApi.trust).mockResolvedValueOnce({ ...trust, liveValue: 30, emptyMin: 12 });
    const warned = (await mount()).container;
    fireEvent.click(warned.querySelector('.shv-tr')!);
    expect(warned.querySelector('.shv-trp .shv-trs')?.textContent).toContain('30 kg');
    expect(warned.querySelector('.shv-trp .shv-trs')?.textContent).toContain('12');
  });

  it('頭の 1 行に「对不上 N 张」「空车偏轻 N 车」。押すとその車だけ・もう一方の数は絞っても変わらない（全部で数える）', async () => {
    const { container } = await mount();
    expect(container.querySelector('.shv-head1 .shv-top2')).not.toBeNull();
    expect(topBtn(container, /^对不上/).textContent).toMatch(/^对不上 1 张/);
    expect(topBtn(container, /^空车偏轻/).textContent).toMatch(/^空车偏轻 1 车/);
    expect(carPlates(container)).toHaveLength(5);

    fireEvent.click(topBtn(container, /^对不上/));
    await settle();
    expect(carPlates(container)).toEqual(['3333']);
    expect(topBtn(container, /^对不上/).getAttribute('aria-pressed')).toBe('true');
    expect(topBtn(container, /^空车偏轻/).textContent).toMatch(/^空车偏轻 1 车/);

    fireEvent.click(topBtn(container, /^空车偏轻/));
    await settle();
    expect(carPlates(container)).toEqual(['4444']);
    expect(topBtn(container, /^对不上/).textContent).toMatch(/^对不上 1 张/);

    fireEvent.click(topBtn(container, /^空车偏轻/));
    await settle();
    expect(carPlates(container)).toHaveLength(5);
  });

  it('按车看の「车牌（摄像头读的）」に誰が読んだか: F8＝「F8」・来場の自動読みと看车牌の先読み＝「自动」', async () => {
    const { container } = await mount();
    const cc = (plate: string) => [...container.querySelectorAll('.shv-car')]
      .find((e) => e.querySelector('.shv-cpl')?.textContent?.startsWith(plate))?.querySelector('.shv-cc') as HTMLElement;
    expect(cc('1111').querySelector('.shv-src.f8')?.textContent).toBe('F8');
    expect(cc('2222').querySelector('.shv-src.auto')?.textContent).toBe('自动');
    expect(cc('2222').querySelector('.shv-bad')?.textContent).toBe('对不上');
    expect(cc('5555').querySelector('.shv-src.auto')?.textContent).toBe('自动');
    expect(cc('3333').querySelector('.shv-src')).toBeNull();
  });

  it('按时间: 既定は停稳 700kg 以上と、伝票が採った・車牌が挂かった読数だけ。「显示」で残りを灰色で出し「只看称重」で戻す', async () => {
    const { container } = await mount();
    await toTime();
    // 出す: 9,300（重い）・420（伝票が採った・硬约束 b）・210（車牌が挂かった・硬约束 d）
    expect(weights(container)).toEqual(['210', '420', '9,300']);
    const slot = screen.getByTestId('shv-fold');
    expect(slot.textContent).toContain('另有 3 笔没停稳/人走过的读数藏着');
    // 「全部称重」の数は畳んだ後の数（押せば見える物の数）
    expect(screen.getByRole('button', { name: /^全部称重/ }).querySelector('b')?.textContent).toBe('3');

    fireEvent.click(within(slot).getByRole('button', { name: '显示' }));
    await settle();
    expect(weights(container)).toEqual(['650', '210', '420', '〜5,100', '310', '9,300']);
    expect(weights(container, '.shv-row.dm')).toEqual(['650', '〜5,100', '310']);
    expect(slot.textContent).toContain('全部读数 6 笔');

    fireEvent.click(within(slot).getByRole('button', { name: '只看称重' }));
    await settle();
    expect(weights(container)).toEqual(['210', '420', '9,300']);
    expect(container.querySelector('.shv-row.dm')).toBeNull();
  });

  it('按时间の行: カメラの車番の席に F8 の札・伝票の車番は単号の後ろ。在秤上の秒数は一覧に無く、右欄の「证据」に畳んである', async () => {
    const { container } = await mount();
    await toTime();
    const row = (w: string) => [...container.querySelectorAll('.shv-row')].find((e) => e.querySelector('.shv-w')?.textContent === `${w}kg`) as HTMLElement;
    expect(row('210').querySelector('.shv-c .shv-src.f8')?.textContent).toBe('F8');
    expect(row('420').querySelector('.shv-n')?.textContent).toBe('90050 · 6666');
    expect(container.querySelector('.shv-row .shv-du')).toBeNull();

    fireEvent.click(row('9,300'));
    await settle();
    const ev = container.querySelector('details.shv-evd') as HTMLDetailsElement;
    expect(ev).not.toBeNull();
    expect(ev.open).toBe(false);
    expect(ev.querySelector('summary')?.textContent).toContain('证据');
    expect(ev.textContent).toContain('在秤上多久');
    expect(ev.textContent).toContain('49 秒');
  });

  it('日期▾: 頭には今天・昨天と「日期」だけ。7 天・30 天・全部は ▾ の中・選ぶと釦がその名前で灯る', async () => {
    const { container } = await mount();
    const head = container.querySelector('.shv-head1') as HTMLElement;
    const seg = head.querySelector('.shv-dt') as HTMLElement;
    const dtb = seg.querySelector('.shv-dtb') as HTMLElement;
    expect(within(seg).getAllByRole('button').map((b) => b.textContent)).toEqual(['今天6', '昨天0', '日期 ▾']);
    expect(within(head).queryByRole('button', { name: /^7 天/ })).toBeNull();
    expect(dtb.textContent).toBe('日期 ▾');
    expect(dtb.className).not.toMatch(/\bon\b/);

    fireEvent.click(dtb);
    await settle();
    const pop = container.querySelector('.shv-dtp') as HTMLElement;
    expect(pop).not.toBeNull();
    expect(['7 天', '30 天', '全部'].map((l) => !!within(pop).getByRole('button', { name: new RegExp(`^${l}`) }))).toEqual([true, true, true]);

    fireEvent.click(within(pop).getByRole('button', { name: /^7 天/ }));
    await settle();
    expect(container.querySelector('.shv-dtp')).toBeNull();
    expect((head.querySelector('.shv-dtb') as HTMLElement).textContent).toBe('7 天 ▾');
    expect((head.querySelector('.shv-dtb') as HTMLElement).className).toMatch(/\bon\b/);
    expect(vi.mocked(scaleHistoryApi.trucksRange)).toHaveBeenLastCalledWith('2026-11-29', DAY, expect.anything());
  });

  it('时间轴は既定で出さない。更多▾ の「时间轴」で開き、もう一度で閉じる', async () => {
    const { container } = await mount();
    expect(container.querySelector('.shv-tl')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^更多/ }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^时间轴/ }));
    await settle();
    expect(container.querySelector('.shv-tl')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^时间轴/ }));
    await settle();
    expect(container.querySelector('.shv-tl')).toBeNull();
  });
});

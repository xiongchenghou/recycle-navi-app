// @vitest-environment jsdom
//
// v2 上の帯の車卡 3 枠と「ほか N 台」（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）の描画テスト（偽ポート）。
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldTab } from './fieldModel';
import type { FieldPortEvent } from './fieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

// v2 上の帯（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）：車卡は 3 枠、溢れたら 3 枠目が「ほか N 台」
const car = (key: string, vehicleNo: string, order: string, fromOffice = false): FieldTab => ({
  key, workId: key, vehicleNo, plate: { region: '', plateClass: '', kana: '' }, rows: [], remark: '', status: 'input',
  dirtySinceSend: false, officeBusyRowKeys: [], officeChangedCells: [], createdOrder: order, fromOffice,
});

async function renderCars(extra: FieldTab[]) {
  const port = createFakeFieldPort('input');
  const open = port.openTabs.bind(port);
  const base = await open();
  port.openTabs = async () => [...(await open()), ...extra];
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findAllByTestId('field-tab');
  return base.length;
}

describe('上の帯の車卡 3 枠', () => {
  it('🔴 3 台までは「ほか」を出さない', async () => {
    const n = await renderCars([]);
    expect(n).toBe(3); // 母数: 偽の来場は 3 台
    expect(screen.getAllByTestId('field-tab')).toHaveLength(3);
    expect(screen.queryByTestId('field-more-cars')).toBeNull();
  });

  it('🔴 5 台なら 2 枚＋「ほか 3 台 ▾」・うち内場からの数も出す', async () => {
    await renderCars([car('w77', '77', '2026-11-14#000001'), car('w88', '88', '2026-11-14#000002', true)]);
    await waitFor(() => expect(screen.getByTestId('field-more-cars')).toBeTruthy());
    expect(screen.getAllByTestId('field-tab')).toHaveLength(2);
    const more = screen.getByTestId('field-more-cars');
    expect(more.textContent).toContain('ほか 3 台 ▾');
    expect(screen.getByTestId('field-more-office').textContent).toBe('うち 内場から 1');
  });

  it('🔴「ほか」から選んだ車は見える枠に入って選ばれ、一覧は閉じる', async () => {
    await renderCars([car('w77', '77', '2026-11-14#000001'), car('w88', '88', '2026-11-14#000002', true)]);
    fireEvent.click(await screen.findByTestId('field-more-cars'));
    const items = screen.getAllByTestId('field-more-item');
    expect(items).toHaveLength(3);
    fireEvent.click(items.find((i) => i.textContent?.includes('88'))!);
    await waitFor(() => expect(screen.queryByTestId('field-more-list')).toBeNull());
    const on = screen.getAllByTestId('field-tab').find((t) => t.classList.contains('on'))!;
    expect(on.textContent).toContain('88');
    expect(on.classList.contains('frm')).toBe(true);
    // 選び直しても枠の数は同じ（2 枚＋ほか）
    expect(screen.getAllByTestId('field-tab')).toHaveLength(2);
    expect(screen.getByTestId('field-more-cars').textContent).toContain('ほか 3 台');
  });

  it('🔴 車番の無い車卡は「車番まだ」', async () => {
    await renderCars([]);
    cleanup();
    const port = createFakeFieldPort('input');
    port.openTabs = async () => [car('w0', '', '2026-11-14#000001')];
    render(<FieldPage port={port} initialLang="ja" />);
    const t = await screen.findByTestId('field-tab');
    expect(t.querySelector('.l1')?.textContent).toBe('車番まだ');
  });

  it('🔴「ほか」の一覧でも同じ車番を見分ける：車両詳細と ①②（Codex P2・#1659：同じ「12」が同じ字で並ぶと別の来場へ量ってしまう）', async () => {
    const p = (region: string, plateClass: string, kana: string) => ({ region, plateClass, kana });
    await renderCars([
      car('w12a', '12', '2026-11-14#000001'),
      car('w12b', '12', '2026-11-14#000002'),
      { ...car('w12s', '12', '2026-11-14#000003'), plate: p('湘南', '432', 'せ') },
    ]);
    fireEvent.click(await screen.findByTestId('field-more-cars'));
    const items = screen.getAllByTestId('field-more-item').filter((i) => i.textContent?.includes('12'));
    expect(items).toHaveLength(3); // 母数: 12 は 3 台とも畳まれている
    const texts = items.map((i) => i.textContent);
    expect(new Set(texts).size).toBe(3);
    expect(texts.some((t) => t?.includes('①'))).toBe(true);
    expect(texts.some((t) => t?.includes('②'))).toBe(true);
    expect(texts.some((t) => t?.includes('湘南 432 せ'))).toBe(true);
  });

  it('🔴 新しい車を打っている間の仮の車卡も 1 台に数え、選ばれた札として見える枠に入る（A #1659 意見①）', async () => {
    const n = await renderCars([]);
    expect(n).toBe(3); // 母数: 偽の来場は 3 台
    expect(screen.queryByTestId('field-more-cars')).toBeNull();
    fireEvent.click(screen.getByTestId('field-new-car'));
    await waitFor(() => expect(screen.getByTestId('field-more-cars')).toBeTruthy());
    // 4 台＝2 枚＋「ほか 2 台」。見えている 2 枚の一つは作成中（選ばれた札）で、来場の車卡は 1 枚だけ
    expect(screen.getByTestId('field-more-cars').textContent).toContain('ほか 2 台');
    expect(screen.getAllByTestId('field-tab')).toHaveLength(1);
    const strip = screen.getByTestId('field-car-strip');
    const creatingCard = [...strip.querySelectorAll('.fm-tab.on')].filter((e) => e.getAttribute('data-testid') !== 'field-tab');
    expect(creatingCard).toHaveLength(1);
    expect(creatingCard[0].textContent).toContain('車番まだ');
  });

  it('🔴 車が 3 台以下に減ったら「ほか」の一覧は閉じたことにする：次にまた 4 台以上になっても勝手に開かない（A #1659 意見②）', async () => {
    const port = createFakeFieldPort('input');
    const base = await port.openTabs();
    let push: ((e: FieldPortEvent) => void) | null = null;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { push = l; return sub(l, o); };
    const five = [...base, car('w77', '77', '2026-11-14#000001'), car('w88', '88', '2026-11-14#000002')];
    port.openTabs = async () => five;
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-more-cars'));
    expect(screen.getByTestId('field-more-list')).toBeTruthy(); // 母数: 一覧は開いた
    act(() => push!({ kind: 'tabs', tabs: base })); // 3 台へ減る（内場が 2 台を伝票にした等）
    await waitFor(() => expect(screen.queryByTestId('field-more-cars')).toBeNull());
    act(() => push!({ kind: 'tabs', tabs: five })); // また 5 台
    await waitFor(() => expect(screen.getByTestId('field-more-cars')).toBeTruthy());
    expect(screen.queryByTestId('field-more-list')).toBeNull();
    expect(screen.getByTestId('field-more-cars').getAttribute('aria-expanded')).toBe('false');
  });
});

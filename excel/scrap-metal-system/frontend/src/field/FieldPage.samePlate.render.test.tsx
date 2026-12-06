// @vitest-environment jsdom
//
// 同車号の 2 台をタブで見分ける（大王 10-24 問答卡「甲」・D 草稿 2ereLXAPqtfZ45L5bacCG3 屏 C）の描画テスト（偽ポート）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FieldTab } from './fieldModel';
import type { FieldPort, FieldPortEvent } from './fieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

const plate = (region = '', plateClass = '', kana = '') => ({ region, plateClass, kana });
const twelve = (key: string, order: string, p = plate()): FieldTab => ({
  key, workId: key, vehicleNo: '12', plate: p, rows: [], remark: '', status: 'input',
  dirtySinceSend: false, officeBusyRowKeys: [], officeChangedCells: [], createdOrder: order,
});

describe('外場タブ：同じ車号の見分け', () => {
  it('🔴「外場」小札は出さず、車号の横に車牌詳細・詳細も同じなら作成順に ①②', async () => {
    // 1234 は姫路 400 あ（他に同じ車号は無い → 番号なし）
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    const base = await screen.findAllByTestId('field-tab');
    expect(base[0].querySelector('[data-testid="field-tab-detail"]')?.textContent).toBe('姫路 400 あ');
    expect(base[0].querySelector('[data-testid="field-tab-dup"]')).toBeNull();
    cleanup();
    // v2 の上の帯は車卡 3 枠（溢れは「ほか」）—— 同じ車号の 3 台だけ並べて見分けを確かめる
    const port = createFakeFieldPort('input');
    port.openTabs = async () => [
      // 並び順と作成順を逆にしておく（① は先に作った方）
      twelve('w12b', '2026-10-24#000009'),
      twelve('w12a', '2026-10-24#000004'),
      twelve('w12s', '2026-10-24#000005', plate('湘南', '432', 'せ')),
    ];
    render(<FieldPage port={port} initialLang="ja" />);
    await waitFor(() => expect(screen.getAllByTestId('field-tab')).toHaveLength(3));
    const tabs = screen.getAllByTestId('field-tab');
    for (const t of tabs) expect(t.querySelector('.fm-type')).toBeNull();
    // 詳細なしの 12 が 2 枚 → 作成順で w12a が ①・w12b が ②
    expect(tabs[0].querySelector('[data-testid="field-tab-dup"]')?.textContent).toBe('②');
    expect(tabs[1].querySelector('[data-testid="field-tab-dup"]')?.textContent).toBe('①');
    expect(tabs[0].querySelector('[data-testid="field-tab-detail"]')).toBeNull();
    // 詳細のある 12 は別の組（番号なし）・詳細を出す
    expect(tabs[2].querySelector('[data-testid="field-tab-dup"]')).toBeNull();
    expect(tabs[2].querySelector('[data-testid="field-tab-detail"]')?.textContent).toBe('湘南 432 せ');
  });

  it('🔴 狭いタブで短い候補になった後に車牌が直ったら、新しい車牌の全文から選び直す（A 変異 PAGE-KEY：FieldPage が候補ごとに key を変える）', async () => {
    // jsdom は寸法を持たない。詳細の札（.fd）だけ 1 字 10px・空き 60px として測らせる
    // 元の測り方は Element 側にある（HTMLElement に足した分は最後に消す）
    const sw = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth')!;
    const cw = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!;
    const len = (el: HTMLElement) => (el.textContent ?? '').length * 10;
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('fd') ? len(this) : sw.get!.call(this); } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('fd') ? Math.min(60, len(this)) : cw.get!.call(this); } });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    try {
      const port = createFakeFieldPort('input');
      let emit: ((e: FieldPortEvent) => void) | null = null;
      const sub = port.subscribe.bind(port);
      port.subscribe = ((listener, onOnline) => { emit = listener; return sub(listener, onOnline); }) as FieldPort['subscribe'];
      port.openTabs = async () => [twelve('w12a', '2026-10-24#000004', plate('姫路', '480', 'さ'))];
      render(<FieldPage port={port} initialLang="ja" />);
      await screen.findAllByTestId('field-tab');
      const detail = () => screen.getByTestId('field-tab-detail').textContent;
      expect(detail()).toBe('480 さ');
      act(() => emit!({ kind: 'tabs', tabs: [twelve('w12a', '2026-10-24#000004', plate('湘南', '5', 'す'))] }));
      expect(detail()).toBe('湘南 5 す');
    } finally {
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      vi.unstubAllGlobals();
    }
  });
});

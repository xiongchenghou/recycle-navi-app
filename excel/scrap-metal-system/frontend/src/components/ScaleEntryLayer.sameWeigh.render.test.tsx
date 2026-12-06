// @vitest-environment jsdom
//
// 裁定 313（大王 11-23・D 稿 4Uo4Cz9PVHSiJgK4tPg6Xj）「称完了就别再催 F8」を、純関数ではなく<b>本物の ScaleEntryLayer の描画</b>で見る。
// 純関数の試験（utils/scaleSameWeigh.test.ts）が緑でも、配線（lastTaken を渡し忘れ・copy と copyLine の取り違え）が切れていれば画面は前のまま催す。

import { act, cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import { useScaleStore } from '../hooks/useScaleLive';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipFormItem } from '../types';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import ScaleEntryLayer from './ScaleEntryLayer';

const truck = (over: Partial<ScaleOne> = {}): ScaleOne => ({
  enabled: true, connected: true, value: 4390, stable: true, seq: 9, taken: false, ageMs: 100, step: 10, ...over,
});
const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const setScale = (one: ScaleOne) => act(() => { useScaleStore.getState().set({ truck: one, small: off } as unknown as ScaleBoth); });

const mark = (seq: number, value: number) => ({ kind: 'scale' as const, source: 'truck' as const, seq, value });
const row = (over: Partial<SlipFormItem> = {}) => ({ productName: '', grossWeight: '', emptyWeight: '', ...over }) as unknown as SlipFormItem;
/** 1 行目: 総重量 5,630・皮重 4,400 とも大秤から入れた（場景 A） */
const weighedOnce = () => [
  row({ productName: '鉄くず', grossWeight: '5630', emptyWeight: '4400', scaleMarks: { gross: mark(1, 5630), tare: mark(2, 4400) } } as Partial<SlipFormItem>),
  row(), row(),
];

function setItems(items: SlipFormItem[]) {
  const id = useSlipTabStore.getState().activeTabId;
  act(() => useSlipTabStore.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, items, slipType: 'PURCHASE' } : t)) })));
  return id;
}

function mount(tabId: string, take = vi.fn(async () => 9)) {
  const tableRef = createRef<HTMLTableElement>();
  const ui = render(
    <>
      <table ref={tableRef}><tbody>
        {[0, 1, 2].map((r) => (
          <tr key={r}>{[0, 1, 2].map((c) => <td key={c}><input data-row={r} data-col={c} /></td>)}</tr>
        ))}
      </tbody></table>
      <ScaleEntryLayer
        tabId={tabId} tableRef={tableRef} isActive locked={false} rowUsable={() => true}
        notice={null} say={vi.fn()} take={take} guardEdit={() => true}
        takeFromHistory={vi.fn(async () => null)} undoFromHistory={vi.fn(async () => undefined)}
      />
    </>,
  );
  return { ...ui, take };
}

const band = () => screen.getByTestId('scale-band-row').querySelector<HTMLElement>('[data-meter]');

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); act(() => useScaleStore.getState().set(null)); });

describe('裁定 313 本物の描画', () => {
  it('場景 A: 4,400 を取った後に 4,390 —— 灰の「同じ計量」・催しの釦なし・複写の条なし・格に預填なし', () => {
    const id = setItems(weighedOnce());
    mount(id);
    setScale(truck({ value: 4390 }));
    expect(band()?.dataset.meter).toBe('same');
    expect(screen.getByTestId('scale-band-row').textContent).toContain('1行目の皮重と同じ計量です');
    expect(screen.getByTestId('scale-band-action').textContent).toBe('');
    expect(screen.queryByText(/上の皮重と同じ/)).toBeNull();
    expect(screen.queryByTestId('scale-cell-ghost')).toBeNull();
  });

  it('場景 C: 同じ計量でも F8 を自分で押せば入る（行き先は 2 行目の総重量）', async () => {
    const id = setItems(weighedOnce());
    const { take } = mount(id);
    setScale(truck({ value: 4390 }));
    await act(async () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleGross' })); });
    expect(take).toHaveBeenCalledWith('truck', 1, 1, undefined);
  });

  it('30kg 違う（4,430・秤の刻み 10kg で切り下げても 20kg を超える）は今までどおり催す', () => {
    const id = setItems(weighedOnce());
    mount(id);
    setScale(truck({ value: 4430 }));
    expect(band()?.dataset.meter).not.toBe('same');
    expect(screen.getByTestId('scale-band-action').textContent).not.toBe('');
    expect(screen.queryByTestId('scale-cell-ghost')).not.toBeNull(); // 預填の検索が効いている証（場景 A の「無い」を空振りにしない）
  });

  it('新しい単（秤から何も入れていない）は今までどおり催す', () => {
    const id = setItems([row(), row(), row()]);
    mount(id);
    setScale(truck({ value: 4390 }));
    expect(band()?.dataset.meter).not.toBe('same');
    expect(screen.getByTestId('scale-band-action').textContent).not.toBe('');
  });
});

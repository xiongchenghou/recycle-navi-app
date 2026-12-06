// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FieldArrivalCards from './FieldArrivalCards';
import FieldTabBadge from '../FieldTabBadge';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useFieldArrivalStore } from '../../stores/useFieldArrivalStore';
import type { SlipTabState } from '../../types';

/**
 * 🔴 外場から来場が届いても、内場の操作を一切奪わない（大王 2026-10-12）。
 * 新タブは裏に足すだけ。アクティブなタブ・焦点・打っている字・カーソルは動かさず、右上の札で知らせる。
 * 切り替わるのは人が「開く」を押したときだけ。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string): SlipTabState => ({ ...emptyTab, id });
const plate = (number: string) => ({ number, region: null, class: null, kana: null });

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useSlipTabStore.setState({ tabs: [tab('t1')], tabOrder: ['t1'], activeTabId: 't1' });
  useFieldArrivalStore.setState({ cards: [] });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount() {
  return render(
    <MemoryRouter initialEntries={['/new-slip']}>
      <input data-testid="typing" />
      <FieldArrivalCards />
    </MemoryRouter>,
  );
}

/** フックと同じ手順: タブを足し、札を積む */
function fieldArrives(workId: string, number: string) {
  act(() => {
    const res = useSlipTabStore.getState().openFieldWorkTab({ workId, shiftId: 's1', plate: plate(number) });
    useFieldArrivalStore.getState().add({ workId, tabId: res.tabId, plateNo: number });
  });
}

describe('外場の到着を知らせる札', () => {
  it('打っている最中に外場タブが届いても、アクティブ・焦点・入力値は動かず、札が出る', () => {
    mount();
    const input = screen.getByTestId('typing') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '1234' } });
    input.setSelectionRange(2, 2);

    fieldArrives('w1', '5678');

    expect(useSlipTabStore.getState().activeTabId).toBe('t1');
    expect(useSlipTabStore.getState().tabs).toHaveLength(2);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('1234');
    expect(input.selectionStart).toBe(2);
    expect(screen.getByTestId('field-arrival-card').textContent).toContain('外場から 車番 5678 が届きました');
  });

  it('🔴 同じ車番で今日もう印刷した伝票が読めたら、札に 1 行足す（読めるまでは出ない・大王 10-20）', () => {
    mount();
    fieldArrives('w1', '1234');
    expect(document.querySelector('[data-same-plate-toast]')).toBeNull();
    const id = useSlipTabStore.getState().tabs.find((x) => x.fieldWork?.workId === 'w1')!.id;
    act(() => useSlipTabStore.getState().patchFieldWork(id, { samePlate: { plateNo: '1234', slips: [
      { slipId: 9, slipNo: 101200, printedTime: '09:41', productName: '銅線', itemCount: 1, netWeight: 50, totalAmount: 5000 },
    ] } }));
    expect(document.querySelector('[data-same-plate-toast]')?.textContent).toBe('⚠ 今日すでに No.101200 あり（09:41・銅線 50kg・¥5,000）');
  });

  it('2 件届けば 2 枚積む', () => {
    mount();
    fieldArrives('w1', '11');
    fieldArrives('w2', '22');
    expect(screen.getAllByTestId('field-arrival-card')).toHaveLength(2);
  });

  it('「あとで」は札だけ下ろし、タブは切り替えない・消えない', () => {
    mount();
    fieldArrives('w1', '11');
    fireEvent.click(screen.getByText('あとで'));
    expect(screen.queryByTestId('field-arrival-card')).toBeNull();
    expect(useSlipTabStore.getState().activeTabId).toBe('t1');
    expect(useSlipTabStore.getState().tabs).toHaveLength(2);
  });

  it('「開く」を押したときだけそのタブへ切り替わり、札と未読の印は消える', () => {
    mount();
    fieldArrives('w1', '11');
    const fieldTabId = useSlipTabStore.getState().tabs[1].id;
    expect(useSlipTabStore.getState().tabs[1].fieldWork?.unseen).toBe(true);
    fireEvent.click(screen.getByTestId('field-arrival-open'));
    expect(useSlipTabStore.getState().activeTabId).toBe(fieldTabId);
    expect(useSlipTabStore.getState().tabs[1].fieldWork?.unseen).toBeFalsy();
    expect(screen.queryByTestId('field-arrival-card')).toBeNull();
  });

  it('利用者が自分でそのタブを開いたら、札は自然に下りる', () => {
    mount();
    fieldArrives('w1', '11');
    act(() => useSlipTabStore.getState().setActiveTab(useSlipTabStore.getState().tabs[1].id));
    expect(screen.queryByTestId('field-arrival-card')).toBeNull();
  });

  it('タブ札: 未読のあいだ「新着」を目立たせ、見たら消える', () => {
    const { rerender } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's', unseen: true }} />);
    expect(document.querySelector('[data-field-unseen]')).not.toBeNull();
    rerender(<FieldTabBadge field={{ workId: 'w', shiftId: 's' }} />);
    expect(document.querySelector('[data-field-unseen]')).toBeNull();
  });
});

describe('外場が車番を直した橙の一行（大王 11-01 ①）', () => {
  it('🔴 客そのまま／PC の車番そのままを言い分け、押せば消える', () => {
    useFieldArrivalStore.setState({ deleted: [], plateNotices: [
      { workId: 'w1', from: '56', to: '58', kind: 'customerKept' },
      { workId: 'w2', from: '12', to: '13', kind: 'pcKept' },
    ] });
    mount();
    const lines = screen.getAllByTestId('field-plate-notice');
    expect(lines.map((l) => l.textContent)).toEqual([
      '外場が車番を 56→58 に直しました。お客様はそのまま',
      '外場が車番を 12→13 に直しました。PC の車番はそのまま',
    ]);
    fireEvent.click(lines[0]);
    expect(screen.getAllByTestId('field-plate-notice')).toHaveLength(1);
    expect(useFieldArrivalStore.getState().plateNotices.map((n) => n.workId)).toEqual(['w2']);
  });
});

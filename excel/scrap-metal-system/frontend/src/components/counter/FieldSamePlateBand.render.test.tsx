// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FieldSamePlateBand from './FieldSamePlateBand';
import * as samePlate from '../../utils/fieldSamePlate';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import type { SamePlateSlip, SlipTabState } from '../../types';

/**
 * 外場タブの黄帯（D 草稿 2uR4VHGvUvLBU6CFikhTyU・大王 10-20 問答卡）。
 * 🔴 印刷を止めない・出口は 3 つ・「同じ荷 → 閉じる」は確認 1 回（既定はキャンセル）・「別の荷」は畳むだけで覚えない。
 */
const slip = (over: Partial<SamePlateSlip> = {}): SamePlateSlip => ({
  slipId: 11, slipNo: 101234, printedTime: '09:41', productName: '銅線', itemCount: 1, netWeight: 120.5, totalAmount: 12000, ...over,
});
let tabId = '';
const tab = (): SlipTabState => useSlipTabStore.getState().tabs.find((x) => x.id === tabId)!;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useSlipTabStore.getState().closeAllTabs();
  tabId = useSlipTabStore.getState().openFieldWorkTab({ workId: 'w1', shiftId: 's1', plate: { number: '1234', region: null, class: null, kana: null } }).tabId;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount() {
  const view = render(<MemoryRouter initialEntries={['/new-slip']}><FieldSamePlateBand tab={tab()} /></MemoryRouter>);
  const refresh = () => view.rerender(<MemoryRouter initialEntries={['/new-slip']}><FieldSamePlateBand tab={tab()} /></MemoryRouter>);
  return { ...view, refresh };
}

describe('FieldSamePlateBand', () => {
  it('🔴 1 枚: 時刻・番号・品名 kg・¥ と 3 つの出口', () => {
    vi.spyOn(samePlate, 'checkSamePlateToday').mockResolvedValue();
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    mount();
    const band = document.querySelector('[data-same-plate="open"]')!;
    expect(band.textContent).toContain('この車番は今日 09:41 に No.101234（銅線 120.5kg・¥12,000）を印刷済みです');
    expect(band.textContent).toContain('同じ荷なら伝票を二重に作らないでください');
    expect(screen.getByText('No.101234 を開く')).toBeTruthy();
    expect(screen.getByText('同じ荷 → この外場の作業を閉じる')).toBeTruthy();
    expect(screen.getByText('別の荷 → このまま続ける')).toBeTruthy();
  });

  it('🔴 3 枚: 件数・新しい 2 枚・「ほか 1 件」', () => {
    vi.spyOn(samePlate, 'checkSamePlateToday').mockResolvedValue();
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [
      slip({ slipId: 3, slipNo: 103, printedTime: '13:00' }), slip({ slipId: 2, slipNo: 102, printedTime: '11:00' }), slip({ slipId: 1, slipNo: 101 }),
    ] } });
    mount();
    expect(document.querySelector('[data-same-plate="open"]')!.textContent).toContain('この車番は今日すでに 3 件 印刷済みです');
    const items = [...document.querySelectorAll('[data-same-plate-list] li')].map((li) => li.textContent);
    expect(items).toEqual(['13:00 No.103（銅線 120.5kg・¥12,000）', '11:00 No.102（銅線 120.5kg・¥12,000）', 'ほか 1 件']);
    expect(screen.getByText('No.103 を開く')).toBeTruthy();
  });

  it('🔴 別の荷 → 灰色の 1 行へ畳む・「もう一度見る」で戻る（覚えない＝付け直すと開いた形）', () => {
    vi.spyOn(samePlate, 'checkSamePlateToday').mockResolvedValue();
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    const view = mount();
    fireEvent.click(screen.getByText('別の荷 → このまま続ける'));
    expect(document.querySelector('[data-same-plate="collapsed"]')!.textContent).toContain('今日 No.101234 あり（別の荷として続行中）');
    expect(tab().fieldWork?.samePlate?.slips).toHaveLength(1);   // 札は変えない
    fireEvent.click(screen.getByText('もう一度見る'));
    expect(document.querySelector('[data-same-plate="open"]')).not.toBeNull();
    fireEvent.click(screen.getByText('別の荷 → このまま続ける'));
    view.unmount();
    mount();
    expect(document.querySelector('[data-same-plate="open"]')).not.toBeNull();
  });

  it('🔴 同じ荷 → 確認を 1 回（既定の焦点はキャンセル・Esc で閉じるだけ）、「閉じる」で後端へ', async () => {
    vi.spyOn(samePlate, 'checkSamePlateToday').mockResolvedValue();
    const close = vi.spyOn(samePlate, 'closeTabAsSameLoad').mockResolvedValue('closed');
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    mount();
    fireEvent.click(screen.getByText('同じ荷 → この外場の作業を閉じる'));
    const dialog = screen.getByTestId('same-load-dialog');
    expect(dialog.textContent).toContain('No.101234 と同じ荷として、この外場の作業を閉じますか？');
    expect(dialog.textContent).toContain('「履歴」に「内場で閉じました（No.101234 と同じ荷）」と残ります');
    expect(dialog.textContent).toContain('No.101234 はそのまま。何も削除しません');
    expect(document.activeElement?.textContent).toBe('キャンセル');
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('same-load-dialog')).toBeNull();
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('同じ荷 → この外場の作業を閉じる'));
    await act(async () => { fireEvent.click(screen.getByTestId('same-load-confirm')); });
    expect(close).toHaveBeenCalledWith(tabId, 11);
  });

  it('閉じられなかったら理由を出し、タブはそのまま使える', async () => {
    vi.spyOn(samePlate, 'checkSamePlateToday').mockResolvedValue();
    vi.spyOn(samePlate, 'closeTabAsSameLoad').mockResolvedValue('final');
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [slip()] } });
    mount();
    fireEvent.click(screen.getByText('同じ荷 → この外場の作業を閉じる'));
    await act(async () => { fireEvent.click(screen.getByTestId('same-load-confirm')); });
    expect(document.querySelector('[data-same-load-result]')!.textContent).toContain('外場の作業はもう終わっています');
  });

  it('まだ読んでいない外場タブは 1 回読みに行く・読んだ車番と同じなら読まない', () => {
    const check = vi.spyOn(samePlate, 'checkSamePlateToday').mockResolvedValue();
    const view = mount();
    expect(check).toHaveBeenCalledWith(tabId);
    expect(document.querySelector('[data-same-plate]')).toBeNull();
    check.mockClear();
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: '1234', slips: [] } });
    view.refresh();
    expect(check).not.toHaveBeenCalled();
  });
});

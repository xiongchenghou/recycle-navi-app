// @vitest-environment jsdom
/**
 * 商品選択の「変更履歴」（裁定 201〔仮番〕第 2 期 ⑥）。本物の部品を描いて、読み込み・絞り込み・記録から戻すを押す。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProductSelectorChangeLog, { type ChangeLogHost } from './ProductSelectorChangeLog';
import { useLayoutStore } from '../stores/useLayoutStore';
import { productApi } from '../api/products';
import { productSelectorTemplatesApi } from '../api/productSelectorTemplates';

vi.mock('../api/products', () => ({ productApi: { getRecentProductChanges: vi.fn() } }));
vi.mock('../api/productSelectorTemplates', () => ({ productSelectorTemplatesApi: { events: vi.fn() } }));

const changes = vi.mocked(productApi.getRecentProductChanges);
const events = vi.mocked(productSelectorTemplatesApi.events);

const EVENTS = [
  { id: 3, templateName: '見本A', kind: 'SAVE', versionNo: 4, at: '2026-11-05T10:36:00', signedName: '架空 太郎', savedBrowser: 'Chrome' },
];
const CHANGES = [
  { id: 11, productId: 10, productName: '鉄くずA', oldPrice: 100, newPrice: 100, changeType: 'CATEGORY', changeReason: '分類変更: 鉄類 → 雑品', createdAt: '2026-11-05T09:00:00', operatorName: '共用-1' },
  { id: 12, productId: 20, productName: '銅A', oldPrice: 900, newPrice: 900, changeType: 'DEACTIVATE', createdAt: '2026-11-04T09:00:00', operatorName: '共用-1' },
  { id: 13, productId: 30, productName: 'アルミ缶', oldPrice: 150, newPrice: 160, changeType: 'MANUAL', createdAt: '2026-11-03T09:00:00', operatorName: '共用-2' },
];

function host(over: Partial<ChangeLogHost> = {}): ChangeLogHost {
  const cats: Record<number, string> = { 10: '雑品', 30: 'アルミ' }; // 20 は外されている
  return {
    categoryOf: (id) => cats[id],
    knownCategories: new Set(['鉄類', '雑品', 'アルミ']),
    undoRecat: vi.fn().mockResolvedValue(undefined),
    undoRemove: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP', resolvedTheme: 'light' } as never);
  events.mockReset().mockResolvedValue(EVENTS as never);
  changes.mockReset().mockResolvedValue({ data: CHANGES } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const state = () => screen.getByTestId('ps-log-state').textContent;
const rowKeys = () => [...document.querySelectorAll('[data-testid^="ps-log-row-"]')].map((e) => e.getAttribute('data-testid')!.replace('ps-log-row-', ''));

describe('変更履歴の面板（⑥）', () => {
  it('模板 200 件・品目 90 日を読み、新しい順に 1 本で出す（読み込み中は状態の行だけ）', async () => {
    render(<ProductSelectorChangeLog host={host()} />);
    expect(state()).toBe('記録を読み込んでいます…');
    await waitFor(() => expect(rowKeys()).toHaveLength(4));
    expect(events).toHaveBeenCalledWith(200);
    expect(changes).toHaveBeenCalledWith(90);
    expect(rowKeys()).toEqual(['t000000000003', 'p000000000011', 'p000000000012', 'p000000000013']);
    expect(state()).toBe('');
    expect(screen.getByTestId('ps-log-row-p000000000013').textContent).toContain('¥150');
    expect(screen.getByTestId('ps-log-row-t000000000003').textContent).toContain('架空 太郎 · Chrome');
  });

  it('絞り込みは 全部／模板／品目 の 3 つ（押した物だけ aria-pressed）', async () => {
    render(<ProductSelectorChangeLog host={host()} />);
    await waitFor(() => expect(rowKeys()).toHaveLength(4));
    fireEvent.click(screen.getByTestId('ps-log-f-tpl'));
    expect(rowKeys()).toEqual(['t000000000003']);
    expect(screen.getByTestId('ps-log-f-tpl').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('ps-log-f-all').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByTestId('ps-log-f-prod'));
    expect(rowKeys()).toEqual(['p000000000011', 'p000000000012', 'p000000000013']);
  });

  it('🔴 戻す釦は 分類変更 と 外す の行だけ・押すと宿主へ頼み、その場で「戻しました」に差し替える（読み直さない）', async () => {
    const h = host();
    render(<ProductSelectorChangeLog host={h} />);
    await waitFor(() => expect(rowKeys()).toHaveLength(4));
    expect(screen.queryByTestId('ps-log-undo-t000000000003')).toBeNull();
    expect(screen.queryByTestId('ps-log-undo-p000000000013')).toBeNull();

    fireEvent.click(screen.getByTestId('ps-log-undo-p000000000011'));
    await waitFor(() => expect(screen.getByTestId('ps-log-done-p000000000011').textContent).toBe('戻しました'));
    expect(h.undoRecat).toHaveBeenCalledWith(10, '鉄類');

    fireEvent.click(screen.getByTestId('ps-log-undo-p000000000012'));
    await waitFor(() => expect(screen.getByTestId('ps-log-done-p000000000012')).toBeTruthy());
    expect(h.undoRemove).toHaveBeenCalledWith(20);
    expect(events).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(rowKeys()).toHaveLength(4);
  });

  it('戻すのに失敗したら同じ席に「失敗」を出す（二度押しても宿主は 1 回だけ）', async () => {
    const h = host({ undoRecat: vi.fn().mockRejectedValue(new Error('x')) });
    render(<ProductSelectorChangeLog host={h} />);
    await waitFor(() => expect(rowKeys()).toHaveLength(4));
    const btn = screen.getByTestId('ps-log-undo-p000000000011');
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('ps-log-err-p000000000011').textContent).toBe('戻せませんでした'));
    expect(h.undoRecat).toHaveBeenCalledTimes(1);
  });

  it('宿主が無ければ戻す釦は 1 つも出さない', async () => {
    render(<ProductSelectorChangeLog />);
    await waitFor(() => expect(rowKeys()).toHaveLength(4));
    expect(document.querySelectorAll('[data-testid^="ps-log-undo-"]')).toHaveLength(0);
  });

  it('片方だけ読めなければ読めた分を出して「一部」と言う・両方だめなら「読めない」・同期で投げても落ちない', async () => {
    events.mockReset().mockRejectedValue(new Error('500'));
    const { unmount } = render(<ProductSelectorChangeLog host={host()} />);
    await waitFor(() => expect(rowKeys()).toHaveLength(3));
    expect(state()).toBe('一部の記録を読めませんでした（読めた分だけ出しています）');
    unmount();

    events.mockReset().mockImplementation(() => { throw new Error('sync'); });
    changes.mockReset().mockRejectedValue(new Error('500'));
    render(<ProductSelectorChangeLog host={host()} />);
    await waitFor(() => expect(state()).toBe('記録を読めませんでした。選品はこのまま使えます'));
    expect(rowKeys()).toHaveLength(0);
  });

  it('何も無ければ「まだ記録がありません」の行だけ', async () => {
    events.mockReset().mockResolvedValue([] as never);
    changes.mockReset().mockResolvedValue({ data: [] } as never);
    render(<ProductSelectorChangeLog host={host()} />);
    await waitFor(() => expect(state()).toBe('この種類の記録はまだありません'));
    expect(rowKeys()).toHaveLength(0);
  });
});

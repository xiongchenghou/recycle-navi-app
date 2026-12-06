import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useSlipSearchStore } from './useSlipSearchStore';

/**
 * 統一検索ボックスの分詞（2026-09-01 F-15①）。
 * JSDoc が謳っていた「スペース区切り AND」を実装に合わせて固定する:
 * - 純数字のみ: 4桁以下=車号 / 5桁以上=伝票No 精確一枚
 * - 数字+文字の混合: 数字→車号/伝票No、文字→顧客名 の AND
 * - 文字のみ（空白含む）: 丸ごと顧客名（全角空白の原文を保持）
 */
describe('useSlipSearchStore.setSearchQuery の分詞', () => {
  beforeEach(() => {
    useSlipSearchStore.getState().setSearchQuery('');
  });

  const parsed = () => {
    const s = useSlipSearchStore.getState();
    return {
      plateNo: s.plateNo,
      customerName: s.customerName,
      slipNoFrom: s.slipNoFrom,
      slipNoTo: s.slipNoTo,
    };
  };

  it('4桁以下の純数字は車号', () => {
    useSlipSearchStore.getState().setSearchQuery('1234');
    expect(parsed()).toEqual({ plateNo: '1234', customerName: '', slipNoFrom: null, slipNoTo: null });
  });

  it('5桁以上の純数字は伝票No 精確一枚', () => {
    useSlipSearchStore.getState().setSearchQuery('38853');
    expect(parsed()).toEqual({ plateNo: '', customerName: '', slipNoFrom: 38853, slipNoTo: 38853 });
  });

  it('「車号 顧客名」の混合は AND に分かれる（丸ごと顧客名にしない）', () => {
    useSlipSearchStore.getState().setSearchQuery('1234 田中');
    expect(parsed()).toEqual({ plateNo: '1234', customerName: '田中', slipNoFrom: null, slipNoTo: null });
  });

  it('「伝票No 顧客名」の混合も AND（全角スペース区切りも同じ）', () => {
    useSlipSearchStore.getState().setSearchQuery('38853　テスト製鋼所');
    expect(parsed()).toEqual({
      plateNo: '', customerName: 'テスト製鋼所', slipNoFrom: 38853, slipNoTo: 38853,
    });
  });

  it('文字のみなら空白を含めて丸ごと顧客名（原文保持）', () => {
    useSlipSearchStore.getState().setSearchQuery('田中　商店');
    expect(parsed().customerName).toBe('田中　商店');
    expect(parsed().plateNo).toBe('');
  });

  it('同タイプ複数は最後が有効', () => {
    useSlipSearchStore.getState().setSearchQuery('12 34');
    expect(parsed().plateNo).toBe('34');
  });
});


describe('今日完了への快捷入口', () => {
  afterEach(() => { vi.useRealTimers(); useSlipSearchStore.getState().resetAll(); });

  it('語を残して他の条件とページを一度で解除し、実行日の完了範囲に戻す', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 3, 23, 59));
    useSlipSearchStore.setState({ searchQuery: '8888 田中', customerName: '田中', plateNo: '8888',
      slipNoFrom: 100111, slipNoTo: 100111, operatorName: '担当', status: 'SAVED',
      slipType: 'SALE', paymentMethod: 'MONTHLY', timeRange: 'custom',
      dateFrom: '2026-09-01', dateTo: '2026-09-02', page: 7, size: 50, sortKey: 'totalAmount', sortDir: 'asc' });
    useSlipSearchStore.getState().showTodayCompleted();
    expect(useSlipSearchStore.getState()).toMatchObject({ searchQuery: '8888 田中', customerName: '田中', plateNo: '8888',
      slipNoFrom: null, slipNoTo: null, operatorName: '', status: 'COMPLETED', slipType: '',
      paymentMethod: '', timeRange: 'today', dateFrom: '2026-10-03', dateTo: '2026-10-03', page: 1, size: 50, sortKey: 'totalAmount', sortDir: 'asc' });
    vi.setSystemTime(new Date(2026, 9, 4, 0, 1));
    useSlipSearchStore.getState().showTodayCompleted();
    expect(useSlipSearchStore.getState()).toMatchObject({ dateFrom: '2026-10-04', dateTo: '2026-10-04' });
  });

  it('完了範囲内でも車号・姓名・票号を絞ってページを移動できる', () => {
    useSlipSearchStore.getState().showTodayCompleted();
    useSlipSearchStore.getState().setSearchQuery('8888 田中');
    useSlipSearchStore.getState().setPage(2);
    expect(useSlipSearchStore.getState()).toMatchObject({ status: 'COMPLETED', plateNo: '8888', customerName: '田中', page: 2 });
    useSlipSearchStore.getState().setSearchQuery('100111');
    expect(useSlipSearchStore.getState()).toMatchObject({ status: 'COMPLETED', slipNoFrom: 100111, slipNoTo: 100111, page: 1 });
  });
});

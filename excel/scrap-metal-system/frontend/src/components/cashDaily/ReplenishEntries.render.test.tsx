// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import ReplenishEntries from './ReplenishEntries';
import { replenishChips } from '../../utils/cashDaily';

afterEach(cleanup);
const zero = { yen10000: 0, yen5000: 0, yen1000: 0, yen500: 0, yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0 };

describe('replenishChips（面額の増減）', () => {
  it('0 は出さず、面額の大きい順。減らしは負の数のまま', () => {
    expect(replenishChips({ ...zero, yen10000: -1, yen1000: 5 })).toEqual([
      { key: 'yen10000', denom: 10000, count: -1 }, { key: 'yen1000', denom: 1000, count: 5 }]);
    expect(replenishChips({ ...zero })).toEqual([]);
  });
  it('旧い記録（delta なし）は null — 0 枚と区別する', () => {
    expect(replenishChips(null)).toBeNull();
    expect(replenishChips(undefined)).toBeNull();
  });
});

const ln = (line: number, denomination: 'yen10000' | 'yen1000', direction: 'IN' | 'OUT', count: number, deleted = false) =>
  ({ line, denomination, direction, count, deleted, deletedAt: null, deletedBy: null });
const ok = () => Promise.resolve({ kind: 'ok' as const });

describe('② の記録（草稿 v3）', () => {
  const rows = [
    { id: 2, time: '14:32', operator: '田中', amount: -5000, kind: 'EXCHANGE' as const, delta: { ...zero, yen10000: -1, yen1000: 5 },
      lines: [ln(1, 'yen1000', 'IN', 5), ln(2, 'yen10000', 'OUT', 1)] },
    { id: 1, time: '08:50', operator: '田中', amount: 40000, delta: { ...zero, yen10000: 4 }, notes: '現金補充' },
  ];

  it('種類の印: kind を持つ記録はそれ、旧い記録は増減の符号から。既定のメモは理由として出さない', () => {
    render(<ReplenishEntries rows={rows} cancelled={[]} />);
    expect(screen.getByTestId('replenish-kind-2').getAttribute('data-kind')).toBe('EXCHANGE');
    expect(screen.getByTestId('replenish-kind-1').getAttribute('data-kind')).toBe('IN');
    expect(screen.getByTestId('replenish-row-1').textContent).not.toContain('現金補充');
  });

  it('見出しを押すと行が開く。旧い記録（行なし）は面額の増減だけ見せ、直す口は無い', () => {
    render(<ReplenishEntries rows={rows} cancelled={[]} onEditLine={ok} />);
    expect(screen.queryByTestId('replenish-lines-2')).toBeNull();
    fireEvent.click(screen.getByTestId('replenish-toggle-2'));
    expect(screen.getByTestId('replenish-line-2-1')).toBeTruthy();
    fireEvent.click(screen.getByTestId('replenish-toggle-1'));
    const legacy = screen.getByTestId('replenish-lines-1');
    expect(within(legacy).getByTestId('replenish-chips').textContent).toContain('cashDaily.denomName.10000 +4');
    expect(legacy.querySelector('input')).toBeNull();
  });

  it('行の枚数を直す: 変えると前後と保存が出て、保存で onEditLine(id, line, 枚数)・済めば saved。0 は保存できない', async () => {
    const onEditLine = vi.fn(ok); const onDone = vi.fn();
    render(<ReplenishEntries rows={rows} cancelled={[]} onEditLine={onEditLine} onDone={onDone} />);
    fireEvent.click(screen.getByTestId('replenish-toggle-2'));
    expect(screen.queryByTestId('replenish-line-save-2-1')).toBeNull();
    fireEvent.change(screen.getByTestId('replenish-line-count-2-1'), { target: { value: '0' } });
    expect((screen.getByTestId('replenish-line-save-2-1') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('replenish-line-count-2-1'), { target: { value: '８' } });
    expect(screen.getByTestId('replenish-line-2-1').textContent).toContain('5 → 8');
    fireEvent.click(screen.getByTestId('replenish-line-save-2-1'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('saved'));
    expect(onEditLine).toHaveBeenCalledWith(2, 1, 8);
    expect(screen.queryByTestId('replenish-line-save-2-1')).toBeNull();
  });

  it('失敗（gone）なら済んだと言わない', async () => {
    const onDone = vi.fn();
    render(<ReplenishEntries rows={rows} cancelled={[]} onDeleteLine={() => Promise.resolve({ kind: 'gone' as const })} onDone={onDone} />);
    fireEvent.click(screen.getByTestId('replenish-toggle-2'));
    fireEvent.click(screen.getByTestId('replenish-line-delete-2-2'));
    await waitFor(() => expect((screen.getByTestId('replenish-line-delete-2-2') as HTMLButtonElement).disabled).toBe(false));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('消した行は取消線で残り「元に戻す」だけが出る（枚数の欄・削除は出ない）', async () => {
    const onRestoreLine = vi.fn(ok); const onDone = vi.fn();
    const withDeleted = [{ ...rows[0], lines: [ln(1, 'yen1000', 'IN', 5), ln(2, 'yen10000', 'OUT', 1, true)] }];
    render(<ReplenishEntries rows={withDeleted} cancelled={[]} onRestoreLine={onRestoreLine} onDone={onDone} />);
    fireEvent.click(screen.getByTestId('replenish-toggle-2'));
    const line = screen.getByTestId('replenish-line-2-2');
    expect(line.getAttribute('data-deleted')).toBe('true');
    expect(line.querySelector('input')).toBeNull();
    expect(screen.queryByTestId('replenish-line-delete-2-2')).toBeNull();
    fireEvent.click(screen.getByTestId('replenish-line-restore-2-2'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('restored'));
    expect(onRestoreLine).toHaveBeenCalledWith(2, 2);
  });

  it('記録ごと消す・消した記録を戻す。V164 より前に消したもの（restorable=false）は戻す口が無い', async () => {
    const onDelete = vi.fn(ok); const onRestore = vi.fn(ok); const onDone = vi.fn();
    const cancelled = [
      { id: 9, time: '10:20', operator: '鈴木', amount: 10000, delta: { ...zero, yen10000: 1 }, cancelledAt: null, cancelledBy: null, restorable: true, reason: '二重' },
      { id: 8, time: null, operator: '旧', amount: 20000, delta: null, cancelledAt: null, cancelledBy: null, restorable: false },
    ];
    render(<ReplenishEntries rows={rows} cancelled={cancelled} onDelete={onDelete} onRestore={onRestore} onDone={onDone} />);
    fireEvent.click(screen.getByTestId('replenish-toggle-2'));
    fireEvent.click(screen.getByTestId('replenish-delete-2'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('deleted'));
    expect(onDelete).toHaveBeenCalledWith(2);
    expect(screen.getByTestId('replenish-cancelled-reason-9').textContent).toContain('二重');
    fireEvent.click(screen.getByTestId('replenish-restore-9'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('restored'));
    expect(onRestore).toHaveBeenCalledWith(9);
    expect(screen.queryByTestId('replenish-restore-8')).toBeNull();
    expect(screen.getByTestId('replenish-cancelled-8').textContent).toContain('cashDaily.b2.noBreakdown');
  });

  it('記録が 1 件も無ければ空の案内', () => {
    render(<ReplenishEntries rows={[]} cancelled={[]} />);
    expect(screen.getByTestId('replenish-empty').textContent).toBe('cashDaily.b2rec.empty');
  });
});

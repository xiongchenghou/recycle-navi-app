// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import RailSlipWeighing from './RailSlipWeighing';
import { railWeighing } from '../../utils/railCheckout';
import { scaleHistoryApi } from '../../api/scaleHistory';

describe('RailSlipWeighing の秤上の車（V231・記録だけ）', () => {
  const w = railWeighing([{ productName: '鉄', grossWeight: '5620', emptyWeight: '3050', netWeight: '2570', unit: 'kg' }]);
  beforeEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('総重量と皮重で別の車なら皮重の格が黄色・行は 3 行のまま', async () => {
    const spy = vi.spyOn(scaleHistoryApi, 'takePlates').mockResolvedValue([
      { takeId: 11, state: 'SOLID', plateNo: '1234' }, { takeId: 12, state: 'SOLID', plateNo: '5678' },
    ]);
    const { container } = render(<RailSlipWeighing weighing={w} takeIds={{ gross: 11, tare: 12 }} />);
    await waitFor(() => expect(screen.getAllByTestId('slip-cam')).toHaveLength(2));
    expect(spy).toHaveBeenCalledWith([11, 12], expect.anything());
    const [g, t] = screen.getAllByTestId('slip-cam');
    expect(g.textContent).toBe('1234');
    expect(t.dataset.tone).toBe('warn');
    expect(t.textContent).toBe('5678');
    expect(screen.getByTestId('rail-cam-swapped').textContent).toContain('1234');
    expect(container.querySelectorAll('.rail-weigh__rows tr')).toHaveLength(3);
  });

  it('取り入れが無い伝票は聞かない・何も出さない', () => {
    const spy = vi.spyOn(scaleHistoryApi, 'takePlates');
    render(<RailSlipWeighing weighing={w} />);
    expect(spy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('slip-cam')).toBeNull();
  });

  it('失敗しても「—」のまま（表は出る）', async () => {
    vi.spyOn(scaleHistoryApi, 'takePlates').mockRejectedValue(new Error('down'));
    render(<RailSlipWeighing weighing={w} takeIds={{ gross: 11, tare: null }} />);
    expect(screen.getByTestId('slip-cam').textContent).toBe('—');
    expect(screen.getByTestId('rail-slip-weighing-net')).toBeTruthy();
  });
});

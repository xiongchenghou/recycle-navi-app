// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gomi = vi.fn();
vi.mock('../api/offSlipCharges', () => ({ offSlipChargeApi: { gomi: (...a: unknown[]) => gomi(...a) } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
import { GomiAddButton, OffSlipChargeRows } from './OffSlipChargeRows';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { OffSlipChargeLine } from '../types';

/** ゴミ行（裁定 151〔仮番〕・D 草稿 v3 TYNZNahEs75mYSDJVAneib） */
const line = (quantity: number): OffSlipChargeLine => ({
  chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity, unitPrice: 150, defaultPrice: 150,
});
const table = (ui: React.ReactNode) => render(<table><tbody>{ui}</tbody></table>);

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); gomi.mockReset(); });
afterEach(cleanup);

describe('ゴミ行', () => {
  it('表と同じ 10 列・行番号の所に「ゴミ」・「紙に出ない」・単価と金額は赤の負数', () => {
    table(<OffSlipChargeRows lines={[line(10)]} locked={false} onChange={vi.fn()} cutLine={false} focusRequest={0} />);
    const row = screen.getByTestId('off-slip-row');
    expect(row.querySelectorAll('td')).toHaveLength(10);
    expect(row.querySelectorAll('td')[0].textContent).toBe('ゴミ');
    expect(row.textContent).toContain('紙に出ない');
    expect(screen.getByTestId('off-slip-amount').textContent).toBe('−¥1,500');
    expect((screen.getByTestId('off-slip-unit-price') as HTMLInputElement).value).toBe('150');
    expect(screen.queryByTestId('off-slip-cut')).toBeNull();
  });

  it('外場が量ったゴミ行（鍵 field:）だけ黄の札「🚚 外場が入力」・PC で打った行には出ない（A 審査 #1224 意见 3）', () => {
    table(<OffSlipChargeRows lines={[{ ...line(120), clientKey: 'field:r1', grossWeight: 130, tareWeight: 10 }, line(5)]} locked={false} onChange={vi.fn()} cutLine={false} focusRequest={0} />);
    const chips = screen.getAllByTestId('off-slip-field-chip');
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toBe('🚚 外場が入力');
    expect(screen.getAllByTestId('off-slip-row')[0].contains(chips[0])).toBe(true);
  });

  it('貨物 7 行のときだけ最初のゴミ行の上に「ここから下は紙に出ません」（行は足さない＝浮かせた札）', () => {
    const { container } = table(<OffSlipChargeRows lines={[line(10), line(2)]} locked={false} onChange={vi.fn()} cutLine focusRequest={0} />);
    expect(screen.getAllByTestId('off-slip-cut')).toHaveLength(1);
    expect(screen.getByTestId('off-slip-cut').textContent).toBe('ここから下は紙に出ません');
    expect(container.querySelectorAll('tr')).toHaveLength(2);
  });

  it('重量を打てば数量へ（0.1 kg 単位）', () => {
    const onChange = vi.fn();
    table(<OffSlipChargeRows lines={[line(0)]} locked={false} onChange={onChange} cutLine={false} focusRequest={0} />);
    fireEvent.change(screen.getByTestId('off-slip-quantity'), { target: { value: '12.34' } });
    expect(onChange).toHaveBeenLastCalledWith([{ ...line(0), quantity: 12.3 }]);
  });

  it('外場が量った行（V187・案 1）: 総重量と皮重を出し、どちらを直しても正味＝差', () => {
    const weighed = { ...line(120), grossWeight: 1300, tareWeight: 1180 };
    const onChange = vi.fn();
    table(<OffSlipChargeRows lines={[weighed]} locked={false} onChange={onChange} cutLine={false} focusRequest={0} />);
    expect((screen.getByTestId('off-slip-quantity') as HTMLInputElement).value).toBe('1300');
    expect((screen.getByTestId('off-slip-tare') as HTMLInputElement).value).toBe('1180');
    expect(screen.getByTestId('off-slip-row').querySelectorAll('td')[6].textContent).toBe('120.0');
    fireEvent.change(screen.getByTestId('off-slip-tare'), { target: { value: '1200' } });
    expect(onChange).toHaveBeenLastCalledWith([{ ...weighed, tareWeight: 1200, quantity: 100 }]);
    fireEvent.change(screen.getByTestId('off-slip-quantity'), { target: { value: '1250.5' } });
    expect(onChange).toHaveBeenLastCalledWith([{ ...weighed, grossWeight: 1250.5, quantity: 70.5 }]);
  });

  it('手打ちの行の皮重は「—」のまま', () => {
    table(<OffSlipChargeRows lines={[line(10)]} locked={false} onChange={vi.fn()} cutLine={false} focusRequest={0} />);
    expect(screen.queryByTestId('off-slip-tare')).toBeNull();
    expect(screen.getByTestId('off-slip-row').querySelectorAll('td')[3].textContent).toBe('—');
  });

  it('focusRequest が増えたら最後のゴミ行の重量へ焦点', () => {
    const view = table(<OffSlipChargeRows lines={[line(3), line(0)]} locked={false} onChange={vi.fn()} cutLine={false} focusRequest={0} />);
    view.rerender(<table><tbody><OffSlipChargeRows lines={[line(3), line(0)]} locked={false} onChange={vi.fn()} cutLine={false} focusRequest={1} /></tbody></table>);
    expect(document.activeElement).toBe(screen.getAllByTestId('off-slip-quantity')[1]);
  });
});

describe('「＋ ゴミ」', () => {
  it('押すと菜単なしで後台のゴミの単価の行を 1 つ渡す', async () => {
    gomi.mockResolvedValue({ data: { id: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', defaultPrice: 120, showOnEntry: true, sortOrder: 10 } });
    const onAdd = vi.fn();
    render(<GomiAddButton visible disabled={false} onAdd={onAdd} />);
    await act(async () => { fireEvent.click(screen.getByTestId('off-slip-add')); });
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: 'ゴミ', unitPrice: 120, quantity: 0 }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('読めなければ行を足さない', async () => {
    gomi.mockRejectedValue(new Error('x'));
    const onAdd = vi.fn();
    render(<GomiAddButton visible disabled={false} onAdd={onAdd} />);
    await act(async () => { fireEvent.click(screen.getByTestId('off-slip-add')); });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('販売: 外寸を残して見えない・押せない（隣の釦を動かさない）', () => {
    render(<GomiAddButton visible={false} disabled={false} onAdd={vi.fn()} />);
    const b = screen.getByTestId('off-slip-add');
    expect(b.className).toContain('invisible');
    expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});

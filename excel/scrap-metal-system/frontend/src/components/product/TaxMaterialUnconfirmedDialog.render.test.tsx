// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { productApi } from '../../api/products';
import { pickSelectMenu } from '../ui/selectMenuTesting';
import TaxMaterialReminderRow from './TaxMaterialReminderRow';
import TaxMaterialUnconfirmedDialog from './TaxMaterialUnconfirmedDialog';

vi.mock('../../api/products', () => ({
  productApi: { getTaxMaterialUnconfirmed: vi.fn(), update: vi.fn(), getAll: vi.fn() },
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock('../../stores/useProductStore', () => ({
  useProductStore: { getState: () => ({ fetchProducts: vi.fn() }) },
}));

const getList = vi.mocked(productApi.getTaxMaterialUnconfirmed);
const update = vi.mocked(productApi.update);
const ok = <T,>(data: T) => ({ data }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  getList.mockResolvedValue(ok([
    { id: 1, name: 'モーター', autoCreated: false },
    { id: 2, name: '自動の品', autoCreated: true },
  ]));
  update.mockResolvedValue(ok({}));
});
afterEach(cleanup);

async function openDialog() {
  const onClose = vi.fn();
  render(<TaxMaterialUnconfirmedDialog onClose={onClose} />);
  await screen.findByText('モーター');
  return onClose;
}
const confirmButton = (id: number) =>
  screen.getByTestId(`tax-material-row-${id}`).querySelector<HTMLButtonElement>('button:not([role="combobox"])')!;
const trigger = (name: string) => screen.getByRole('combobox', { name: new RegExp(`^${name}`) });

describe('TaxMaterialUnconfirmedDialog（裁定 207）', () => {
  it('区分を選ぶまで確定を押せず、選択肢に未分類を出さない', async () => {
    await openDialog();
    expect(confirmButton(1).disabled).toBe(true);
    fireEvent.click(trigger('モーター'));
    const values = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).map(o => o.dataset.value);
    expect(values).toEqual(['COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE']);
  });

  it('理由が空なら送らず、理由へ戻す', async () => {
    await openDialog();
    pickSelectMenu(trigger('モーター'), 'OTHER_METAL');
    fireEvent.click(confirmButton(1));
    expect(update).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalled();
  });

  it('確定は区分と理由だけを送り、行は同じ場所に残して閉じるときに変更ありと返す', async () => {
    const onClose = await openDialog();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' 税理士回答 ' } });
    pickSelectMenu(trigger('モーター'), 'COPPER_BASED');
    fireEvent.click(confirmButton(1));
    await waitFor(() => expect(update).toHaveBeenCalledWith(1, {
      taxMaterialClassification: 'COPPER_BASED',
      taxMaterialChangeReason: '税理士回答',
    }));
    await screen.findByText(/✓/);
    expect(screen.getByTestId('tax-material-list').querySelectorAll('li')).toHaveLength(2);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
  });

  it('保存に失敗した行は確定済みにしない', async () => {
    update.mockRejectedValueOnce(new Error('boom'));
    await openDialog();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '理由' } });
    pickSelectMenu(trigger('モーター'), 'COPPER_BASED');
    fireEvent.click(confirmButton(1));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.queryByText(/✓/)).toBeNull();
  });

  it('読めなかったら再試行できる', async () => {
    getList.mockRejectedValueOnce(new Error('boom'));
    render(<TaxMaterialUnconfirmedDialog onClose={vi.fn()} />);
    const list = screen.getByTestId('tax-material-list');
    await waitFor(() => expect(list.querySelector('button')).not.toBeNull());
    fireEvent.click(list.querySelector('button')!);
    await screen.findByText('モーター');
  });
});

describe('TaxMaterialReminderRow', () => {
  const reminder = (state: 'hidden' | 'pending' | 'allDone' | 'failed', count: number | null) =>
    ({ settled: true, state, count, reload: vi.fn().mockResolvedValue(undefined) });

  it('0 件の日は何も出さない', () => {
    const { container } = render(<TaxMaterialReminderRow reminder={reminder('hidden', 0)} />);
    expect(container.firstChild).toBeNull();
  });
  it('件数を出し、押すと確認の窓が開く', async () => {
    render(<TaxMaterialReminderRow reminder={reminder('pending', 32)} />);
    const row = screen.getByTestId('tax-material-reminder');
    expect(row.textContent).toContain('32');
    fireEvent.click(row);
    await screen.findByText('モーター');
  });
  it('読めなかったときは 0 件と違う顔で再試行を出す', () => {
    const r = reminder('failed', null);
    render(<TaxMaterialReminderRow reminder={r} />);
    fireEvent.click(screen.getByRole('button'));
    expect(r.reload).toHaveBeenCalled();
  });
});

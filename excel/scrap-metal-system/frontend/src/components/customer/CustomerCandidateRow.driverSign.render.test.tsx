// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Customer, CustomerContact } from '../../types';

const contacts = vi.hoisted(() => ({ rows: [] as Array<Partial<CustomerContact>> }));
vi.mock('../../api/customers', () => ({
  customerApi: { listContacts: vi.fn(async () => ({ data: contacts.rows })) },
}));
vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: { getSideImage: vi.fn(() => new Promise(() => {})) },
}));

import CustomerCandidateRow from './CustomerCandidateRow';

const corporate = { id: 7, name: '架空商事', plateNo: '1234', corporate: true } as unknown as Customer;
const css = Object.values(import.meta.glob('../../styles/order-entry.css', { query: '?raw', import: 'default', eager: true }))[0] as string;

function renderRow(over: { customer?: Customer; salesMode?: boolean; onContinue?: ((c?: unknown) => void) | null } = {}) {
  const onSelect = vi.fn();
  const onContinue = over.onContinue === null ? undefined : (over.onContinue ?? vi.fn());
  const customer = over.customer ?? corporate;
  render(<CustomerCandidateRow customer={customer} testMode={false} context="new-slip" highlighted={false}
    salesMode={over.salesMode} identity={<span>{customer.name}</span>} details={null}
    plate={<span>1234</span>} history={null} actions={null} onSelect={onSelect} onContinue={onContinue as never}
    onHover={vi.fn()} />);
  return { onSelect, onContinue };
}
const cardIds = () => Array.from(screen.getByTestId('candidate-driver-strip').querySelectorAll('[data-last]'))
  .map(e => Number(e.getAttribute('data-testid')!.replace('candidate-driver-', '')));

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  contacts.rows = [
    { id: 31, customerId: 7, name: '架空 一郎', updatedAt: '2026-10-01T00:00:00' },
    { id: 32, customerId: 7, name: '架空 二郎', updatedAt: '2026-10-02T00:00:00' },
    { id: 33, customerId: 99, name: '別会社の人' },
  ];
});
afterEach(() => cleanup());

/**
 * 裁定 175〔仮番〕（大王 2026-11-01 問答卡 Q1「是，一下选好」Q2「不预选，只排第一并标出来」）:
 * 法人の候補行の下段に「今回はどなた？」の司機カード。カードを押す＝会社＋今回の司機を一緒に選ぶ。
 * 行の他の所は従来どおり会社だけ。前回この車号で来た人は先頭＋印だけで、自動では選ばない。素の下拉は撤去。
 */
describe('法人の候補行の司機カード（裁定 175）', () => {
  it('🔴 カードを押すと会社＋その司機で続行（onContinue に司機を渡す）・会社だけの onSelect は呼ばない', async () => {
    const { onSelect, onContinue } = renderRow();
    fireEvent.click(await screen.findByTestId('candidate-driver-pick-31'));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ id: 31, name: '架空 一郎' }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('行の他の所を押すと会社だけが選ばれる（続行へは流さない）・素の下拉は無い', async () => {
    const { onSelect, onContinue } = renderRow();
    await screen.findByTestId('candidate-driver-pick-31');
    fireEvent.mouseDown(screen.getByText('架空商事'));
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(onContinue).not.toHaveBeenCalled();
    expect(document.querySelector('select')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('続行の無い呼び出し（顧客管理など）ではカードを押しても会社だけ・新司機の入口は出さない', async () => {
    const { onSelect } = renderRow({ onContinue: null });
    fireEvent.click(await screen.findByTestId('candidate-driver-pick-32'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('candidate-driver-new')).toBeNull();
  });

  it('「＋ 新司机」は司機を決めずに会社で続行（iPad で証明書を読んで登録）', async () => {
    const { onContinue } = renderRow();
    fireEvent.click(await screen.findByTestId('candidate-driver-new'));
    expect(onContinue).toHaveBeenCalledWith();
  });

  it('他社の人は出さない・最近の順', async () => {
    renderRow();
    await screen.findByTestId('candidate-driver-pick-31');
    expect(cardIds()).toEqual([32, 31]);
    expect(screen.queryByText('別会社の人')).toBeNull();
  });

  it('🔴 前回この車号で来た司機は先頭＋印。ただし自動では選ばない（Q2）', async () => {
    const { onSelect, onContinue } = renderRow({ customer: { ...corporate, slipPlateLastContactId: 31 } as Customer });
    await screen.findByTestId('candidate-driver-pick-31');
    expect(cardIds()).toEqual([31, 32]);
    expect(screen.getByTestId('candidate-driver-31').getAttribute('data-last')).toBe('true');
    expect(screen.getByTestId('candidate-driver-32').getAttribute('data-last')).toBe('false');
    expect(screen.getByTestId('candidate-driver-31').textContent).toContain('前回この車');
    expect(onContinue).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('5 人以上は 3 人＋「全部 N 位」。開いた中のカードも同じく会社＋司機で続行', async () => {
    contacts.rows = [1, 2, 3, 4, 5].map(i => ({ id: 30 + i, customerId: 7, name: `架空 ${i}`, updatedAt: `2026-10-0${i}T00:00:00` }));
    const { onContinue } = renderRow();
    const all = await screen.findByTestId('candidate-driver-all');
    expect(cardIds()).toHaveLength(3);
    expect(all.textContent).toContain('5');
    expect(screen.queryByTestId('candidate-driver-panel')).toBeNull();
    fireEvent.click(all);
    const panel = screen.getByTestId('candidate-driver-panel');
    expect(panel.querySelectorAll('[data-last]')).toHaveLength(5);
    fireEvent.click(screen.getByTestId('candidate-driver-panel-pick-31'));
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ id: 31 }));
  });

  it('4 人までは全員を並べ「全部」は出さない', async () => {
    contacts.rows = [1, 2, 3, 4].map(i => ({ id: 30 + i, customerId: 7, name: `架空 ${i}` }));
    renderRow();
    await screen.findByTestId('candidate-driver-pick-31');
    expect(cardIds()).toHaveLength(4);
    expect(screen.queryByTestId('candidate-driver-all')).toBeNull();
    expect(screen.getByTestId('candidate-driver-roster')).toBeTruthy();
  });

  it('販売では帯を出さない（司機の署名は買取だけ）', async () => {
    renderRow({ salesMode: true });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByTestId('candidate-driver-strip')).toBeNull();
  });

  it('🔴 帯は読込中・0 人・カードのどの状態でも同じ高さ（64px 固定・裁定 111）', () => {
    expect(css.length).toBeGreaterThan(1000);
    const rule = css.match(/\.customer-candidate-drivers\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/(^|;|\s)height:\s*64px/);
    expect(rule).not.toMatch(/min-height|max-height/);
  });
});

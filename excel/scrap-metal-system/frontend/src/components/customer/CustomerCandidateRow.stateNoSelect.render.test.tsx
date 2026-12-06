// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Customer } from '../../types';

const contacts = vi.hoisted(() => ({ rows: [] as Array<{ id: number; customerId: number; name: string }> }));
vi.mock('../../api/customers', () => ({
  customerApi: { listContacts: vi.fn(async () => ({ data: contacts.rows })) },
}));
vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: { getSideImage: vi.fn(() => new Promise(() => {})) },
}));

import CustomerCandidateRow from './CustomerCandidateRow';

const corporate = { id: 7, name: '架空商事', plateNo: '1234', corporate: true } as unknown as Customer;
const individual = { id: 8, name: '架空 太郎', plateNo: '5678', corporate: false } as unknown as Customer;

function renderRow(customer: Customer, onSelect = vi.fn(), onContinue = vi.fn(), salesMode = false) {
  render(<CustomerCandidateRow customer={customer} testMode={false} context="new-slip" highlighted={false} salesMode={salesMode}
    identity={<span>{customer.name}</span>} details={null} plate={<span>{customer.plateNo}</span>}
    history={null} actions={null} onSelect={onSelect} onContinue={onContinue} onHover={vi.fn()} />);
  return { onSelect, onContinue };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  contacts.rows = [{ id: 31, customerId: 7, name: '架空 司机' }];
});
afterEach(() => cleanup());

/**
 * 🔴 大王 2026-10-12「客户列表…点击或双击无法选中这个客户…点击了没反应」:
 * 法人行の「先确认本次司机」・状態・存档の説明を押しても選ばれなかった（REQ-20261005-03 の撤回）。
 * 行のどこを押しても客を選ぶ。選ばないのは自分の働きを持つ物（司機カード・「⋯」・操作釦）だけ（裁定 175 で下拉は撤去）。
 */
describe('法人候选行：点哪里都选中客户（10-12）', () => {
  it('🔴 法人行不出「选中后再选司机」状态牌（司机卡逐人说・裁定 175）；点法人徽章、帯的标题都选中客户', async () => {
    const { onSelect } = renderRow(corporate);
    await screen.findByTestId('candidate-driver-pick-31');
    expect(screen.queryByText('选中后再选司机')).toBeNull();
    expect(document.querySelector('.customer-candidate-state')).toBeNull();
    fireEvent.mouseDown(screen.getByTestId('candidate-corp-badge'));
    fireEvent.mouseDown(screen.getByTestId('candidate-driver-strip').querySelector('.candidate-driver-label')!);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('点司机卡、「⋯」都不走「只选会社」（卡＝会社＋司机走 onContinue；⋯ 只开菜单）', async () => {
    const { onSelect, onContinue } = renderRow(corporate);
    const pick = await screen.findByTestId('candidate-driver-pick-31');
    fireEvent.mouseDown(pick); fireEvent.click(pick);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ id: 31 }));
    const more = screen.getByTestId('candidate-driver-menu-31');
    fireEvent.mouseDown(more); fireEvent.click(more);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId('candidate-driver-menu-list-31')).toBeTruthy();
  });

  it('阳性对照：点行的其他地方、键盘 Enter（无「选择客户」按钮） 照旧选中客户', () => {
    const { onSelect } = renderRow(corporate);
    fireEvent.mouseDown(screen.getByText('架空商事'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    // 素の「选择客户」釦は置かない（Q-20261008-05）
    expect(screen.queryByText('选择客户')).toBeNull();
    const row = document.querySelector('.customer-candidate-row') as HTMLElement;
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('销售模式的法人行：缩略图位置的普通「客户」占位字照旧选中（1.3 §188：不是司机说明）', () => {
    const { onSelect } = renderRow(corporate, vi.fn(), vi.fn(), true);
    const placeholder = screen.getByText('客户');
    expect(placeholder.closest('[data-candidate-no-select]')).toBeNull();
    fireEvent.mouseDown(placeholder);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('个人客户行不受影响：点状态文字照旧选中（只改法人司机状态）', () => {
    const { onSelect } = renderRow(individual);
    fireEvent.mouseDown(document.querySelector('.customer-candidate-state')!);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

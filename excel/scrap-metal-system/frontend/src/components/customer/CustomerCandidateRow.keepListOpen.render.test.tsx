// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Customer } from '../../types';

// 5 人＝帯は 3 人＋「全部 5 位」（探す欄はその中にある）
vi.mock('../../api/customers', () => ({
  customerApi: { listContacts: vi.fn(async () => ({ data: [1, 2, 3, 4, 5].map(i => ({ id: 30 + i, customerId: 7, name: `架空 司机${i}` })) })) },
}));
vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: { getSideImage: vi.fn(() => new Promise(() => {})) },
}));
// 名簿窓の中身はここでは問わない（開閉で保持を取る／外すことだけ）
vi.mock('./DriverManager', () => ({
  DriverManagerModal: ({ onClose }: { onClose: () => void }) =>
    <div role="dialog" data-testid="driver-manager-stub"><button type="button" onClick={onClose}>close</button></div>,
}));

import CustomerCandidateRow from './CustomerCandidateRow';

const corporate = { id: 7, name: '架空商事', plateNo: '1234', corporate: true } as unknown as Customer;

type PreviewFn = (owner: string, open: boolean, options?: { closeIfFocusLeft?: boolean }) => void;
type PreviewMock = ReturnType<typeof vi.fn<PreviewFn>>;
function rowProps(onPreviewChange: PreviewMock, salesMode = false, customer = corporate) {
  return { customer, testMode: false, context: 'new-slip', highlighted: false, salesMode,
    identity: <span>{customer.name}</span>, details: null, plate: <span>{customer.plateNo}</span>,
    history: null, actions: null, onSelect: vi.fn(), onContinue: vi.fn(), onHover: vi.fn(), onPreviewChange };
}
const calls = (fn: PreviewMock, suffix: string) => fn.mock.calls.filter(([key]) => String(key).endsWith(suffix));
async function openSearch() {
  fireEvent.click(await screen.findByTestId('candidate-driver-all'));
  return screen.getByTestId('candidate-driver-search');
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
});
afterEach(() => cleanup());

/**
 * REQ-20261005-03 F1（真实浏览器实测）: 候选列表在车号框失焦 250ms 后由父级关闭（SlipForm keepFieldOpen）。
 * 司机帯的按钮都不许抢走车号框的焦点；需要焦点的（「全部」里的搜索框、名单窗口）用「保持」让列表别关（REQ06）。
 * 裁定 175 起旧的存档 select 已撤，保持改由搜索框与窗口来取。
 */
describe('司机帯不让候选列表关掉', () => {
  it('F1: 帯的标题文字 mousedown 被 preventDefault 并选客（点哪里都选客）', async () => {
    const props = rowProps(vi.fn<PreviewFn>());
    render(<CustomerCandidateRow {...props} />);
    await screen.findByTestId('candidate-driver-all');
    const label = screen.getByTestId('candidate-driver-strip').querySelector('.candidate-driver-label')!;
    expect(fireEvent.mouseDown(label)).toBe(false);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
  });

  it('F1: 司机卡、「⋯」、「全部」的 mousedown 都被 preventDefault（车号框不失焦），且不选会社', async () => {
    const props = rowProps(vi.fn<PreviewFn>());
    render(<CustomerCandidateRow {...props} />);
    const all = await screen.findByTestId('candidate-driver-all');
    expect(fireEvent.mouseDown(screen.getByTestId('candidate-driver-pick-35'))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByTestId('candidate-driver-menu-35'))).toBe(false);
    expect(fireEvent.mouseDown(all)).toBe(false);
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('F1 对照: 「全部」里的空白处 mousedown 也不抢焦点、不选客；搜索框本身不被 preventDefault（要拿焦点打字）', async () => {
    const props = rowProps(vi.fn<PreviewFn>());
    render(<CustomerCandidateRow {...props} />);
    const search = await openSearch();
    expect(fireEvent.mouseDown(screen.getByTestId('candidate-driver-panel'))).toBe(false);
    expect(fireEvent.mouseDown(search)).toBe(true);
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('REQ06 F2: 焦点进搜索框时请求保持；离开时用同一鍵释放并请父级在焦点离开时收起', async () => {
    const fn = vi.fn<PreviewFn>();
    const props = rowProps(fn);
    render(<CustomerCandidateRow {...props} />);
    const search = await openSearch();
    fireEvent.focus(search);
    const [key, open] = fn.mock.calls.at(-1)!;
    expect(String(key)).toMatch(/:driver-search$/);
    expect(open).toBe(true);
    fireEvent.change(search, { target: { value: '司机2' } });
    expect(calls(fn, ':driver-search').filter(([, o]) => o === false), '打字中不释放').toHaveLength(0);
    fireEvent.blur(search);
    expect(fn).toHaveBeenLastCalledWith(key, false, { closeIfFocusLeft: true });
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('🔴 REQ06: 搜索框→名单窗口：保持换成窗口的鍵；搜索框迟到的 blur 不解窗口的保持；关窗才解', async () => {
    const fn = vi.fn<PreviewFn>();
    render(<CustomerCandidateRow {...rowProps(fn)} />);
    const search = await openSearch();
    fireEvent.focus(search);
    fireEvent.click(screen.getByTestId('candidate-driver-roster'));
    expect(screen.getByTestId('driver-manager-stub')).toBeTruthy();
    const modalKey = calls(fn, ':driver-modal').find(([, o]) => o === true)?.[0];
    expect(modalKey).toBeTruthy();
    expect(calls(fn, ':driver-search').at(-1)?.[1], '换人时先放掉搜索框的保持').toBe(false);
    fireEvent.blur(search);
    expect(calls(fn, ':driver-modal').filter(([, o]) => o === false)).toHaveLength(0);
    fireEvent.click(screen.getByText('close'));
    expect(fn).toHaveBeenLastCalledWith(modalKey, false, { closeIfFocusLeft: true });
  });

  it('REQ06: 焦点在搜索框时组件卸载，也释放登记过的鍵（不请求收起）', async () => {
    const fn = vi.fn<PreviewFn>();
    render(<CustomerCandidateRow {...rowProps(fn)} />);
    fireEvent.focus(await openSearch());
    const key = fn.mock.calls.find(([, o]) => o === true)![0];
    cleanup();
    const last = fn.mock.calls.at(-1)!;
    expect([last[0], last[1]]).toEqual([key, false]);
    expect(last[2], '卸载时不请求收起').toBeUndefined();
  });

  it('REQ06 P2: 焦点在搜索框时同一行切到销售（帯被移除、无 blur），释放当初登记的鍵', async () => {
    const fn = vi.fn<PreviewFn>();
    const { rerender } = render(<CustomerCandidateRow {...rowProps(fn)} />);
    fireEvent.focus(await openSearch());
    const key = calls(fn, ':driver-search').find(([, o]) => o === true)![0];
    rerender(<CustomerCandidateRow {...rowProps(fn, true)} />);
    expect(screen.queryByTestId('candidate-driver-search')).toBeNull();
    expect(calls(fn, ':driver-search').filter(([, o]) => o === false).map(([k]) => k)).toEqual([key]);
  });

  it('REQ06 P2: 焦点在搜索框时这一行的归属资格变了（客户资料版本变化），释放旧鍵', async () => {
    const fn = vi.fn<PreviewFn>();
    const { rerender } = render(<CustomerCandidateRow {...rowProps(fn)} />);
    fireEvent.focus(await openSearch());
    const key = calls(fn, ':driver-search').find(([, o]) => o === true)![0];
    const updated = { ...corporate, updatedAt: '2026-10-05T13:40:00' } as Customer;
    rerender(<CustomerCandidateRow {...rowProps(fn, false, updated)} />);
    expect(calls(fn, ':driver-search').filter(([, o]) => o === false).map(([k]) => k)).toEqual([key]);
  });

  it('REQ06 P2 对照: 没有登记过保持时切到销售，不发任何释放（不碰别的保持者）', async () => {
    const fn = vi.fn<PreviewFn>();
    const { rerender } = render(<CustomerCandidateRow {...rowProps(fn)} />);
    await screen.findByTestId('candidate-driver-all');
    rerender(<CustomerCandidateRow {...rowProps(fn, true)} />);
    expect(fn).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { customerApi } from '../api/customers';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import type { Customer } from '../types';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    dispatchEvent() { return false; } })) as typeof window.matchMedia;
});
beforeEach(() => {
  // 確認行を開くと「一緒に消える物」の下見を取る。ここでは注意なしで返す（削除の流れだけを見る）
  vi.spyOn(customerApi, 'batchAction').mockResolvedValue({ data: { action: 'DELETE', dryRun: true, results: [], counts: {} } } as never);
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: null, operatorId: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const customers = [
  { id: 41, name: '合成客户甲', plateNo: '111', plateRegion: '習志野', plateClass: '100', plateKana: 'あ', region: '', features: '', totalTransactions: 34, totalAmount: 1234 },
  { id: 42, name: '合成客户乙', plateNo: '222', region: '', features: '', totalTransactions: 0, totalAmount: 0 },
] as Customer[];

function openConfirmation(name = '合成客户甲') {
  const row = screen.getByRole('button', { name: `选择${name}` });
  fireEvent.mouseDown(within(row).getByTitle('删除客户'));
  return screen.getByRole('button', { name: '删除' });
}
function pendingDelete() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Awaited<ReturnType<typeof customerApi.delete>>>((ok, fail) => {
    resolve = () => ok({ status: 204, statusText: 'No Content', data: null, headers: {}, config: { headers: {} } as never });
    reject = fail;
  });
  const request = vi.spyOn(customerApi, 'delete').mockImplementation(() => promise);
  return { request, resolve, reject };
}
function show(onDeleted = vi.fn()) {
  const onSelect = vi.fn();
  render(<CustomerSearchDropdown results={customers} selectedCustomerId={41} visible loading={false}
    onSelect={onSelect} onCustomerDeleted={onDeleted} />);
  return { onDeleted, onSelect };
}

describe('客户候选删除确认的实际激活事件与异步归属', () => {
  it('兼容mouse事件被取消后仍由原生click启动删除，不误选客户', async () => {
    const deletion = pendingDelete();
    const { onSelect, onDeleted } = show();
    const button = openConfirmation();
    // Real browsers suppress compatibility mousedown after canceled pointerdown.
    // Send pointerdown + click, deliberately NOT the missing compatibility event.
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    await waitFor(() => expect(deletion.request).toHaveBeenCalledWith(41));
    expect(onSelect).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: '正在删除…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true);
    deletion.resolve();
    await waitFor(() => expect(onDeleted).toHaveBeenCalledExactlyOnceWith(41));
    expect(screen.queryByRole('button', { name: '正在删除…' })).toBeNull();
  });

  it('重复原生click不会并发提交同一次删除', async () => {
    const deletion = pendingDelete();
    const { onDeleted } = show();
    const button = openConfirmation();
    // Native buttons dispatch click for both pointer and keyboard activation.
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(deletion.request).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: '正在删除…' }).getAttribute('aria-busy')).toBe('true');
    deletion.resolve();
    await waitFor(() => expect(onDeleted).toHaveBeenCalledExactlyOnceWith(41));
  });

  it('权限或证件保存期拒绝显示原原因并允许明确重试，不伪报成功', async () => {
    const deletion = pendingDelete();
    const { onDeleted } = show();
    fireEvent.click(openConfirmation());
    await waitFor(() => expect(deletion.request).toHaveBeenCalledTimes(1));
    const error = new AxiosError('synthetic retention refusal');
    error.response = { status: 409, statusText: 'Conflict', data: { message: '合成记录须保留，不能删除' },
      headers: {}, config: { headers: {} } as never };
    deletion.reject(error);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '合成记录须保留，不能删除');
    expect((screen.getByRole('button', { name: '删除' }) as HTMLButtonElement).disabled).toBe(false);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '选择合成客户甲' })).toBeTruthy();
    deletion.request.mockResolvedValueOnce({ status: 204, statusText: 'No Content', data: null, headers: {}, config: { headers: {} } as never });
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledExactlyOnceWith(41));
    expect(deletion.request).toHaveBeenCalledTimes(2);
  });

  it('迟到的甲删除完成不会关闭乙的新确认，也不会把乙作为删除回调目标', async () => {
    const deletion = pendingDelete();
    const { onDeleted, onSelect } = show();
    fireEvent.click(openConfirmation());
    await waitFor(() => expect(deletion.request).toHaveBeenCalledTimes(1));
    openConfirmation('合成客户乙');
    deletion.resolve();
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(41));
    expect(screen.getByText('要删除「合成客户乙」吗？删除后无法恢复（单据会保留）')).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalledWith(42);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('迟到的甲拒绝不会作为乙的删除错误显示', async () => {
    const deletion = pendingDelete();
    show();
    fireEvent.click(openConfirmation());
    openConfirmation('合成客户乙');
    deletion.reject(new Error('synthetic failure'));
    await waitFor(() => expect((screen.getByRole('button', { name: '删除' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('要删除「合成客户乙」吗？删除后无法恢复（单据会保留）')).toBeTruthy();
  });

  it('普通候选行的鼠标和键盘选择传出完整原客户DTO，不仅显示姓名', () => {
    const { onSelect } = show();
    const row = screen.getByRole('button', { name: '选择合成客户甲' });
    fireEvent.mouseDown(row);
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect.mock.calls.map(([customer]) => customer)).toEqual([customers[0], customers[0]]);
    expect(onSelect.mock.calls[0][0]).toBe(customers[0]);
  });

  it('取消使用原生按钮click关闭确认，完全不请求删除', () => {
    const request = vi.spyOn(customerApi, 'delete');
    show();
    openConfirmation();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});

// 確認行の予約枠（大王 2026-11-02「你可以提醒，但是不能让我无法删除」・A 審 #1287 意見①）
describe('删除确认行：会一起消失的记录只提醒，不挡删除', () => {
  const slot = () => screen.getByTestId('customer-delete-notice-slot');
  function preview(warnings: string[] | null) {
    return vi.mocked(customerApi.batchAction).mockResolvedValue(
      { data: { action: 'DELETE', dryRun: true, counts: { WOULD_DO: 1 }, results: [{ id: 41, outcome: 'WOULD_DO', warnings }] } } as never);
  }

  it('有提醒：预留格里列出证件与请款书，删除钮照样可按', async () => {
    const deletion = pendingDelete();
    preview(['ID_RETENTION', 'INVOICES']);
    const { onDeleted } = show();
    const button = openConfirmation();
    expect(slot().textContent).toBe('正在查会一起消失的记录…');
    const warnings = await screen.findByTestId('customer-delete-warnings');
    expect(customerApi.batchAction).toHaveBeenCalledWith('DELETE', [41], true);
    expect(warnings.textContent).toBe('⚠ 本人确认记录还在保存期（3 年）内——证件图会一起删除 ／ 有请款书——会连请款书一起删除');
    expect(slot().contains(warnings)).toBe(true);
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    deletion.resolve();
    await waitFor(() => expect(onDeleted).toHaveBeenCalledExactlyOnceWith(41));
  });

  it('无提醒：查完后预留格清空，不留「正在查」', async () => {
    preview([]);
    show();
    openConfirmation();
    await waitFor(() => expect(slot().textContent).toBe(''));
    expect(screen.queryByTestId('customer-delete-warnings')).toBeNull();
  });

  it('查不到（下见失败）：预留格清空，删除钮仍可按', async () => {
    const deletion = pendingDelete();
    vi.mocked(customerApi.batchAction).mockRejectedValue(new Error('synthetic offline'));
    const { onDeleted } = show();
    const button = openConfirmation();
    await waitFor(() => expect(slot().textContent).toBe(''));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    deletion.resolve();
    await waitFor(() => expect(onDeleted).toHaveBeenCalledExactlyOnceWith(41));
  });

  it('打开确认行时把整行滚进可见范围（最后一位也不被截断）', () => {
    const scroll = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement, arg?: boolean | ScrollIntoViewOptions) { scroll(this, arg); };
    try {
      show();
      openConfirmation('合成客户乙');
      const confirmRow = scroll.mock.calls.map(([el]) => el as HTMLElement).find(el => el.dataset.deleteConfirm === '42');
      expect(confirmRow).toBeTruthy();
      expect(scroll.mock.calls.find(([el]) => el === confirmRow)?.[1]).toEqual({ block: 'nearest' });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

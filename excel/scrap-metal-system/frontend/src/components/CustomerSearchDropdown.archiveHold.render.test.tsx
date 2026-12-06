// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { idDocumentApi } from '../api/idDocuments';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() } });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  // 5 人＝帯は 3 人＋「全部 5 位」（探す欄はその中にある・裁定 175）
  vi.spyOn(customerApi, 'listContacts').mockImplementation(async (id: number) =>
    ({ data: [1, 2, 3, 4, 5].map(i => ({ id: id * 10 + i, customerId: id, name: `架空 司机${id}-${i}` })) }) as never);
  vi.spyOn(idDocumentApi, 'getSideImage').mockImplementation(() => new Promise(() => {}));
});
afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.useRealTimers(); vi.restoreAllMocks(); });

const corp = (id: number) => ({ id, name: `架空商事${id}`, plateNo: '2468', corporate: true } as unknown as Customer);

function show(results: Customer[] = [corp(2)]) {
  const anchor = document.createElement('input');
  // 锚点不在视口内时层会自己 onClose（防滚出画面）—— 给它一个可见的矩形，只测保持的释放
  anchor.getBoundingClientRect = () => ({ top: 10, bottom: 40, left: 10, right: 200, width: 190, height: 30,
    x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(anchor);
  const anchorRef = createRef<HTMLInputElement>() as { current: HTMLInputElement | null };
  anchorRef.current = anchor;
  const onClose = vi.fn();
  const onEditingChange = vi.fn();
  render(<CustomerSearchDropdown results={results} onSelect={vi.fn()} visible loading={false}
    counterTestMode={false} anchorRef={anchorRef} onClose={onClose} onEditingChange={onEditingChange} />);
  return { anchor, onClose, onEditingChange };
}

// 锚点在 jsdom 里没有尺寸，层的定位未完成时是 visibility:hidden —— 直接按元素取。各行の「全部」を開いて探す欄を出す
async function driverSearches(n: number) {
  await waitFor(() => expect(document.querySelectorAll('[data-testid="candidate-driver-all"]')).toHaveLength(n));
  document.querySelectorAll<HTMLButtonElement>('[data-testid="candidate-driver-all"]').forEach(b => fireEvent.click(b));
  const pick = () => [...document.querySelectorAll<HTMLInputElement>('[data-testid="candidate-driver-search"]')];
  await waitFor(() => expect(pick()).toHaveLength(n));
  return pick();
}

/**
 * REQ-20261005-06（F2/F3）: 司机帯「全部」里的搜索框在焦点期间保持候选列表；离开后若焦点既不在车号栏也不在列表里，就收起。
 * （裁定 175 前は存档 select が同じ保持を取っていた。select は撤去、同じ契約を搜索框で守る）
 * 只解自己的保持：别的保持者、编辑、三选都不被关掉。onClose 不在 state updater 里调用。
 */
describe('候选列表：司机帯搜索框的保持与离开后收起', () => {
  it('焦点进搜索框时报「编辑中」，离开到页面别处后收起列表', async () => {
    const { onClose, onEditingChange } = show();
    const [search] = await driverSearches(1);
    act(() => { search.focus(); });
    expect(onEditingChange).toHaveBeenLastCalledWith(true);
    act(() => { search.blur(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('离开后焦点回到车号栏（锚点）时不收起', async () => {
    const { anchor, onClose } = show();
    const [search] = await driverSearches(1);
    act(() => { search.focus(); });
    act(() => { anchor.focus(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('从一行的搜索框换到另一行的搜索框：旧的释放不关掉新保持者', async () => {
    const { onClose, onEditingChange } = show([corp(2), corp(3)]);
    const [first, second] = await driverSearches(2);
    act(() => { first.focus(); });
    act(() => { second.focus(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(onClose).not.toHaveBeenCalled();
    expect(onEditingChange).toHaveBeenLastCalledWith(true);
    act(() => { second.blur(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('迟到的旧释放（保持者已换成别人）不清掉新保持者、也不收起', async () => {
    const { onClose, onEditingChange } = show([corp(2), corp(3)]);
    const [first, second] = await driverSearches(2);
    fireEvent.focus(first);
    fireEvent.focus(second);            // 新保持者
    fireEvent.blur(first);              // 旧的迟到释放（焦点并未真正移动 → activeElement 在 body）
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(onClose).not.toHaveBeenCalled();
    expect(onEditingChange).toHaveBeenLastCalledWith(true);
  });

  it('对照：只在搜索框、司机卡上 mousedown 不会收起', async () => {
    const { onClose } = show();
    const [search] = await driverSearches(1);
    fireEvent.mouseDown(search);
    fireEvent.mouseDown(document.querySelector('[data-testid$="pick-21"]')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(onClose).not.toHaveBeenCalled();
  });
});

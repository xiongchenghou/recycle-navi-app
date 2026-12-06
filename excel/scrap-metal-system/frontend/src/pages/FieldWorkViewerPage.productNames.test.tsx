// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import FieldWorkViewerPage from './FieldWorkViewerPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { decodeFieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { SHIFT, snapshotFixture, shiftsFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import type { FieldSharedWorkApi } from '../api/fieldSharedWork';
import type { ProductLoader } from '../hooks/useProductNameIndex';
import { waitForMenuOption } from '../components/ui/selectFieldTesting';

const BIG = '9223372036854775807';
function apiWithProduct(productId: string): FieldSharedWorkApi {
  const raw = JSON.stringify(snapshotFixture());
  const needle = `"productId":"${BIG}"`;
  expect(raw.split(needle).length - 1).toBe(1); // 置き換える対象がちょうど 1 か所（itemId の同値には触れない）
  const snap = JSON.parse(raw.replace(needle, `"productId":"${productId}"`));
  return {
    shifts: vi.fn(async () => shiftsFixture() as never),
    context: vi.fn<FieldSharedWorkApi['context']>(async (actor, shift, existing) => ({
      wireVersion: 'staff-work-context/1', principalKind: 'STAFF', principalId: actor,
      deviceKey: existing ?? 'pc_key', shiftId: shift.shiftId, mode: shift.mode,
    })),
    list: vi.fn(async () => ({ items: [snapshotFixture().result.kernel.result.summary] as never, nextToken: null })),
    snapshot: vi.fn(async () => decodeFieldSnapshot(snap)),
  };
}
async function openRecorded(api: FieldSharedWorkApi, loader: ProductLoader) {
  render(<MemoryRouter><FieldWorkViewerPage api={api} loadProducts={loader} /></MemoryRouter>);
  await waitForMenuOption(new RegExp(SHIFT));
  fireEvent.change(screen.getByRole('combobox', { name: 'FIELD 班次' }), { target: { value: SHIFT } });
  fireEvent.click(await screen.findByRole('button', { name: '登记只读连接（仅需一次）' }));
  fireEvent.click(await screen.findByRole('button', { name: /2026-10-03.*1.*0/ }));
  return screen.findByRole('region', { name: '已记录来源' });
}

beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.setState({ token: 'synthetic', operatorId: 7, role: 'OPERATOR' });
  useLayoutStore.setState({ locale: 'zh-CN' });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(cleanup);

describe('外场观察页：出所的品目显示品名', () => {
  it('查得到就显示品名，并把 ID 作为小字保留（陽性対照）', async () => {
    const recorded = await openRecorded(apiWithProduct('42'), async () => [{ id: 42, name: '黄铜' }]);
    await waitFor(() => expect(recorded.querySelector('[data-product-name]')?.textContent).toContain('黄铜'));
    expect(recorded.querySelector('[data-product-name]')?.textContent).toContain('42');
    expect(recorded.querySelector('[data-product-id-only]')).toBeNull();
  });

  it('查不到就只显示 ID，并说明（不猜品名）', async () => {
    const recorded = await openRecorded(apiWithProduct('43'), async () => [{ id: 42, name: '黄铜' }]);
    await waitFor(() => expect(recorded.querySelector('[data-product-id-only="unknown"]')).toBeTruthy());
    expect(within(recorded).getByText('43')).toBeTruthy();
    expect(within(recorded).getByText(/未找到品名/)).toBeTruthy();
    expect(recorded.textContent).not.toContain('黄铜');
  });

  it('目录还在加载时显示 ID 和「正在读取品名」，加载完成后替换为品名', async () => {
    let release!: (v: { id: number; name: string }[]) => void;
    const loader: ProductLoader = () => new Promise((resolve) => { release = resolve; });
    const recorded = await openRecorded(apiWithProduct('42'), loader);
    expect(recorded.querySelector('[data-product-id-only="loading"]')).toBeTruthy();
    expect(within(recorded).getByText(/正在读取品名/)).toBeTruthy();
    expect(recorded.querySelector('[data-product-name]')).toBeNull();
    await act(async () => release([{ id: 42, name: '黄铜' }]));
    await waitFor(() => expect(recorded.querySelector('[data-product-name]')?.textContent).toContain('黄铜'));
  });

  it('目录读取失败时仍显示 ID（页面不中断）并给出提示', async () => {
    const recorded = await openRecorded(apiWithProduct('42'), async () => { throw new Error('offline'); });
    await waitFor(() => expect(recorded.querySelector('[data-product-id-only="failed"]')).toBeTruthy());
    expect(within(recorded).getByText('42')).toBeTruthy();
    expect(within(recorded).getByText(/无法取得品名/)).toBeTruthy();
  });

  it('只读：没有采用／保存／打印等入口', async () => {
    await openRecorded(apiWithProduct('42'), async () => [{ id: 42, name: '黄铜' }]);
    expect(screen.queryByRole('button', { name: /^(保存|采用|正式采用|打印|付款|导出)$/ })).toBeNull();
  });
});

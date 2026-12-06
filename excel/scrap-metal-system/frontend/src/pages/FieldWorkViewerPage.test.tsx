// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import FieldWorkViewerPage from './FieldWorkViewerPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { decodeFieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { SHIFT, snapshotFixture, shiftsFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import type { FieldSharedWorkApi } from '../api/fieldSharedWork';
import { canAccess, visibleEntries } from '../navConfig';
import { waitForMenuOption } from '../components/ui/selectFieldTesting';
function apiFixture(): FieldSharedWorkApi {
  return {
    shifts: vi.fn(async () => shiftsFixture() as never),
    context: vi.fn<FieldSharedWorkApi['context']>(async (actor, shift, existing) => ({
      wireVersion: 'staff-work-context/1',
      principalKind: 'STAFF',
      principalId: actor,
      deviceKey: existing ?? 'pc_key',
      shiftId: shift.shiftId,
      mode: shift.mode,
    })),
    list: vi.fn(async () => ({
      items: [snapshotFixture().result.kernel.result.summary] as never,
      nextToken: null,
    })),
    snapshot: vi.fn(async () => decodeFieldSnapshot(snapshotFixture())),
  };
}
beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.setState({ token: 'synthetic', operatorId: 7, role: 'OPERATOR' });
  useLayoutStore.setState({ locale: 'zh-CN' });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
describe('FIELD read-only page', () => {
  it('keeps 101 real work buttons after periodic refresh, counts More separately, and renders refreshed summaries', async () => {
    vi.useFakeTimers();
    const api = apiFixture();
    let refreshed = false;
    const rows = (start: number, length: number) => Array.from({ length }, (_, i) => ({
      ...snapshotFixture().result.kernel.result.summary,
      workId: `00000000-0000-4000-8000-${(start + i).toString(16).padStart(12, '0')}`,
      callNumber: start + i,
      callDate: refreshed ? '2026-10-04' : '2026-10-03',
    }));
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      const cursor = refreshed ? 'fresh-tail' : 'first-tail';
      if (after === null) return { items: rows(1, 100) as never, nextToken: cursor };
      if (after === cursor) return { items: rows(101, 1) as never, nextToken: null };
      throw new Error('unexpected cursor');
    });
    const settle = async () => act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
    render(<MemoryRouter><FieldWorkViewerPage api={api} /></MemoryRouter>);
    await settle();
    fireEvent.change(screen.getByRole('combobox', { name: 'FIELD 班次' }), { target: { value: SHIFT } });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '登记只读连接（仅需一次）' }));
    await settle();
    const list = screen.getByRole('complementary', { name: '工作列表' });
    expect(within(list).getAllByRole('button', { pressed: false })).toHaveLength(100);
    fireEvent.click(within(list).getByRole('button', { name: '下一页' }));
    await settle();
    expect(within(list).getAllByRole('button', { pressed: false })).toHaveLength(101);
    expect(within(list).queryByRole('button', { name: '下一页' })).toBeNull();
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    expect(within(list).getAllByRole('button', { pressed: false })).toHaveLength(101);
    expect(within(list).getByRole('button', { name: /2026-10-04 · 101 ·/ })).toBeTruthy();
    expect(within(list).queryByRole('button', { name: /2026-10-03/ })).toBeNull();
    expect(within(list).queryByRole('button', { name: '下一页' })).toBeNull();
  });
  it('shows trusted shift, raw empty input separately from source gross and server recorded net, without formal actions', async () => {
    const api = apiFixture();
    render(
      <MemoryRouter initialEntries={['/field-work']}>
        <FieldWorkViewerPage api={api} />
      </MemoryRouter>
    );
    await waitForMenuOption(new RegExp(SHIFT));
    fireEvent.change(screen.getByRole('combobox', { name: 'FIELD 班次' }), { target: { value: SHIFT } });
    fireEvent.click(await screen.findByRole('button', { name: '登记只读连接（仅需一次）' }));
    fireEvent.click(await screen.findByRole('button', { name: /2026-10-03.*1.*0/ }));
    const raw = await screen.findByRole('region', { name: '当前原始输入' });
    const recorded = screen.getByRole('region', { name: '已记录来源' });
    expect(within(raw).getByText('空字符串')).toBeTruthy();
    expect(within(recorded).getByText('55.00')).toBeTruthy();
    expect(within(recorded).getByText('53')).toBeTruthy();
    expect(within(recorded).getByText('9223372036854775807')).toBeTruthy();
    expect(screen.getByText('原始输入已变化')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(保存|采用|打印|付款|导出)$/ })).toBeNull();
    act(() => useLayoutStore.setState({ locale: 'ja-JP' }));
    expect(screen.getByRole('heading', { name: 'FIELD 読取専用ワーク台' })).toBeTruthy();
    expect(screen.getByText('55.00')).toBeTruthy();
  });
  it('shows discovery failure as unavailable, never as a successful empty shift list', async () => {
    const api = apiFixture();
    api.shifts = vi.fn(async () => {
      throw new Error('not deployed');
    });
    render(
      <MemoryRouter initialEntries={['/field-work']}>
        <FieldWorkViewerPage api={api} />
      </MemoryRouter>
    );
    expect(await screen.findByText('接口不可用或协议不符')).toBeTruthy();
    expect(screen.queryByText('当前没有开放的 FIELD 班次')).toBeNull();
  });
  it('navigation admits ADMIN/OPERATOR but fails closed for unknown/null role', () => {
    // 菜单は外場開関が開いているときだけ出る（開関の扱いは navConfig.fieldFeature.test.ts）
    const on = { field: true };
    expect(visibleEntries('ADMIN', on).some((e) => e.to === '/field-work')).toBe(true);
    expect(visibleEntries('OPERATOR', on).some((e) => e.to === '/field-work')).toBe(true);
    expect(visibleEntries(null, on).some((e) => e.to === '/field-work')).toBe(false);
    expect(canAccess('/field-work', 'UNKNOWN')).toBe(false);
  });
});

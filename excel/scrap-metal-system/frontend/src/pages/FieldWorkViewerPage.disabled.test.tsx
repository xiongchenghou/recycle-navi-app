// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import FieldWorkViewerPage from './FieldWorkViewerPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { shiftsFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import type { FieldSharedWorkApi } from '../api/fieldSharedWork';

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
function api(shifts: FieldSharedWorkApi['shifts']): FieldSharedWorkApi {
  return {
    shifts,
    context: vi.fn() as never,
    list: vi.fn() as never,
    snapshot: vi.fn() as never,
  };
}
const renderPage = (a: FieldSharedWorkApi) =>
  render(<MemoryRouter><FieldWorkViewerPage api={a} loadProducts={async () => []} /></MemoryRouter>);

beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.setState({ token: 'synthetic', operatorId: 7, role: 'OPERATOR' });
  useLayoutStore.setState({ locale: 'ja-JP' });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(cleanup);

describe('外場連携が無効（後端が 404）のとき', () => {
  it('「外場連携は現在無効です」を 1 か所で言い、権限なし／空一覧と誤解させず、操作できる部品を出さない', async () => {
    renderPage(api(vi.fn(async () => { throw httpError(404); })));
    const notice = await screen.findByRole('status', { name: '外場連携は現在無効です' });
    expect(notice.textContent).toContain('サーバー側で外場機能がまだ有効になっていない');
    expect(notice.hasAttribute('data-field-disabled')).toBe(true);
    // 「権限なし」「シフトが無い」と読ませない
    expect(screen.queryByText('読取権限がありません')).toBeNull();
    expect(screen.queryByText('現在、開いている FIELD シフトはありません')).toBeNull();
    expect(screen.queryByText('API が利用できない、またはプロトコル不一致')).toBeNull();
    // シフトの選択・読込の部品は出さない（ここから何かを始めさせない）
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: '登记只读连接（仅需一次）' })).toBeNull();
    // 白画面でも読込中のままでもない
    expect(screen.queryByText('取得中')).toBeNull();
    expect(screen.getByRole('heading', { name: 'FIELD 読取専用ワーク台' })).toBeTruthy();
  });

  it('「もう一度確認する」で再確認でき、有効になっていれば通常の画面に戻る', async () => {
    const shifts = vi.fn<FieldSharedWorkApi['shifts']>();
    shifts.mockRejectedValueOnce(httpError(404));
    shifts.mockResolvedValue(shiftsFixture() as never);
    renderPage(api(shifts));
    await screen.findByRole('status', { name: '外場連携は現在無効です' });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度確認する' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toBeTruthy());
    expect(screen.queryByRole('status', { name: '外場連携は現在無効です' })).toBeNull();
  });

  it('403（権限なし）は従来どおり「読取権限がありません」で、無効の案内とは別', async () => {
    renderPage(api(vi.fn(async () => { throw httpError(403); })));
    await waitFor(() => expect(screen.getAllByText('読取権限がありません').length).toBeGreaterThan(0));
    expect(screen.queryByRole('status', { name: '外場連携は現在無効です' })).toBeNull();
  });

  it.each([
    ['zh-CN', '外场联动当前未开启', '重新确认'],
    ['en-US', 'Field link is currently off', 'Check again'],
  ] as const)('%s でも案内と再確認ボタンが出る', async (locale, title, recheck) => {
    useLayoutStore.setState({ locale });
    renderPage(api(vi.fn(async () => { throw httpError(404); })));
    await screen.findByRole('status', { name: title });
    expect(screen.getByRole('button', { name: recheck })).toBeTruthy();
  });
});

// @vitest-environment jsdom
//
// 顧客詳細の見出しの 統合・隠す・⋯削除（大王 2026-10-25 客户页改版 ⑦）は、宿主（顧客管理）が渡す。
// 出すかどうかは**一覧の行の釦と同じ権限**（統合＝canUseMergeWizard・隠す/削除＝ADMIN）で決め、
// 押した先は一覧の釦と同じ入口（統合ウィザード・名前つきの一括確認）へ繋ぐ。
// 詳細の中身はここでは見ない（CustomerDetailModal.*.render.test.tsx の受け持ち）—— 渡す props だけを確かめる。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const api = vi.hoisted(() => ({
  getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn(), listHidden: vi.fn(),
  batchAction: vi.fn(), idThumbs: vi.fn(),
}));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  // 本物と同じく「返った」を 1 回知らせる（知らせないと顧客管理が下の一覧を画かない・裁定 120）
  function IntakePanelStub({ onSettled }: { onSettled?: () => void }) {
    useEffect(() => { onSettled?.(); }, [onSettled]);
    return null;
  }
  return { default: IntakePanelStub };
});
vi.mock('../components/customer/CustomerMergeWizard', () => ({
  default: ({ initialTarget }: { initialTarget: { name: string } }) => <div data-testid="merge-wizard">{initialTarget.name}</div>,
}));

type HostActions = { merge?: () => void; hide?: { label: string; run: () => void }; remove?: () => void };
vi.mock('../components/CustomerDetailModal', () => ({
  default: ({ hostActions, dataStatus, onClose }: { hostActions?: HostActions; dataStatus?: unknown; onClose: () => void }) => (
    <div data-testid="detail-stub" data-status={JSON.stringify(dataStatus ?? null)}>
      {hostActions?.merge && <button onClick={() => { onClose(); hostActions.merge!(); }}>stub-merge</button>}
      {hostActions?.hide && <button onClick={() => { onClose(); hostActions.hide!.run(); }}>{hostActions.hide.label}</button>}
      {hostActions?.remove && <button onClick={() => { onClose(); hostActions.remove!(); }}>stub-remove</button>}
    </div>
  ),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import CustomerManagement from './CustomerManagement';

const STATUS = { idImage: 'MISSING', name: 'FULL', address: 'PRESENT', phone: 'MISSING' };
const rows = [{ id: 2, name: '架空 花子', plateNo: '1002', dataStatus: STATUS }];

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }, clear: () => storage.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' });
  useCustomerSearchStore.getState().resetAll();
  api.getAllPaged.mockResolvedValue({ data: { list: rows, total: 1, totalPages: 1, hiddenCount: 0 } });
  api.advancedSearchPaged.mockResolvedValue({ data: { list: rows, total: 1, totalPages: 1, hiddenCount: 0 } });
  api.getRegions.mockResolvedValue({ data: [] });
  api.listHidden.mockResolvedValue({ data: { list: [], total: 0, totalPages: 1 } });
  api.idThumbs.mockResolvedValue({ data: [] });
  api.batchAction.mockImplementation((action: string, ids: number[], dryRun: boolean) => Promise.resolve({ data: {
    action, dryRun, results: ids.map((id) => ({ id, outcome: 'WOULD_DO' })), counts: { WOULD_DO: ids.length },
  } }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ role: null }); });

const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
/** v10（裁定 170）: 行の操作はいつも見える「⋯」の中（hover だけの釦は無い） */
async function openRowAction(item: 'detail' | 'edit', index = 0) {
  const menus = await screen.findAllByTestId(/^customer-row-menu-\d+$/);
  await act(async () => { fireEvent.click(menus[index]); });
  await act(async () => { fireEvent.click(screen.getByTestId(`customer-row-${item}`)); });
}

async function openDetail() {
  render(<MemoryRouter initialEntries={['/customers']}><CustomerManagement /></MemoryRouter>);
  await openRowAction('detail');
  return screen.getByTestId('detail-stub');
}

describe('顧客詳細へ渡す 資料の状態・見出しの釦', () => {
  it('資料の状態は一覧の行のものをそのまま渡す（判定し直さない）', async () => {
    const stub = await openDetail();
    expect(JSON.parse(stub.getAttribute('data-status')!)).toEqual(STATUS);
  });

  it('管理員: 統合はウィザードを、その人を対象に開く', async () => {
    await openDetail();
    await click(screen.getByText('stub-merge'));
    expect(screen.getByTestId('merge-wizard').textContent).toBe('架空 花子');
  });

  it('管理員: 隠すは 1 人だけの下見を送り、削除は名前つきの確認を開く（まだ消さない）', async () => {
    await openDetail();
    await click(screen.getByText('一覧から隠す'));
    expect(api.batchAction).toHaveBeenLastCalledWith('HIDE', [2], true);
    await click(screen.getByTestId('customer-batch-cancel'));

    await openRowAction('detail');
    await click(screen.getByText('stub-remove'));
    expect(api.batchAction).toHaveBeenLastCalledWith('DELETE', [2], true);
    expect(api.batchAction).not.toHaveBeenCalledWith('DELETE', [2], false);
    expect((await screen.findByTestId('customer-batch-dialog')).getAttribute('data-action')).toBe('DELETE');
  });

  it('事務員: 統合・隠す・削除のどれも渡さない（一覧の行の釦と同じ）', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    await openDetail();
    expect(screen.queryByText('stub-merge')).toBeNull();
    expect(screen.queryByText('一覧から隠す')).toBeNull();
    expect(screen.queryByText('stub-remove')).toBeNull();
  });
});

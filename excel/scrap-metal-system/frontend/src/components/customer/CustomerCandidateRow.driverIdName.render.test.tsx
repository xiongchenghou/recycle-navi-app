// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { Customer } from '../../types';
import { customerApi } from '../../api/customers';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../api/customers', () => ({
  customerApi: {
    listContacts: vi.fn(async () => ({ data: [
      { id: 31, customerId: 7, name: '渡辺', phone: '000-0000-0000', primary: false, idDocumentName: '渡邊 四郎', idNameRelation: 'EXPANDS', manage: { idDocumentCount: 1 } },
      { id: 32, customerId: 7, name: '例示 二郎', primary: true, idDocumentName: '別人 花子', idNameRelation: 'DIFFERENT', manage: { idDocumentCount: 1 } },
      { id: 33, customerId: 7, name: '高橋', primary: false, idDocumentName: '髙橋 五郎', idNameRelation: 'BIRTH_MISMATCH', manage: { idDocumentCount: 1 } },
    ] })),
    updateContact: vi.fn(async () => ({ data: { id: 31, customerId: 7, name: '渡邊 四郎', primary: false } })),
  },
}));
vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: { getSideImage: vi.fn(() => new Promise(() => {})) },
}));

import CustomerCandidateRow from './CustomerCandidateRow';

const corporate = { id: 7, name: '株式会社例示運輸', plateNo: '88', corporate: true } as unknown as Customer;

function renderRow() {
  const onSelect = vi.fn();
  const onContinue = vi.fn();
  render(<CustomerCandidateRow customer={corporate} testMode={false} context="new-slip" highlighted={false}
    identity={<span>{corporate.name}</span>} details={null} plate={<span>88</span>} history={null} actions={null}
    onSelect={onSelect} onContinue={onContinue} onHover={vi.fn()} />);
  return { onSelect, onContinue };
}
const openMenu = async (id: number) => {
  fireEvent.click(await screen.findByTestId(`candidate-driver-menu-${id}`));
  return screen.getByTestId(`candidate-driver-menu-list-${id}`);
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe('法人の運転手の名前を証明書の氏名へ直す（大王 2026-10-13 問答卡・草図 ③ → 裁定 175 で司機カードの「⋯」へ）', () => {
  it('🔴 登録名が姓だけなら「⋯」に「証明書どおり直す」→ 運転手だけ PUT（会社名は触らない・選ばない）・元に戻せる', async () => {
    const { onSelect, onContinue } = renderRow();
    const menu = await openMenu(31);
    const rename = screen.getByTestId('candidate-driver-rename-31');
    expect(menu.contains(rename)).toBe(true);
    expect(rename.textContent).toContain('渡邊 四郎');
    expect(rename.tagName).toBe('BUTTON');   // 素の釦なので Enter・Space でも押せる
    await act(async () => { fireEvent.click(rename); });
    expect(customerApi.updateContact).toHaveBeenCalledWith(7, 31, { name: '渡邊 四郎', phone: '000-0000-0000', primary: false });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onContinue).not.toHaveBeenCalled();
    expect(screen.queryByTestId('candidate-driver-menu-list-31'), '押したら「⋯」は閉じる').toBeNull();
    const call = vi.mocked(toast.success).mock.calls.at(-1)!;
    await act(async () => { (call[1] as unknown as { action: { onClick: () => void } }).action.onClick(); });
    expect(customerApi.updateContact).toHaveBeenLastCalledWith(7, 31, { name: '渡辺', phone: '000-0000-0000', primary: false });
  });

  it('名前が違う運転手は札で知らせるだけ（直す項目を出さない）', async () => {
    renderRow();
    expect((await screen.findByTestId('candidate-driver-status-32')).textContent).toBe('証明書の名前が違う');
    await openMenu(32);
    expect(screen.queryByTestId('candidate-driver-rename-32')).toBeNull();
  });

  it('🔴 写しの生年月日が運転手と違えば「生年月日が違う」と別の札で出し、直す項目を出さない', async () => {
    renderRow();
    const status = await screen.findByTestId('candidate-driver-status-33');
    expect(status.textContent).toBe('証明書の生年月日が違う');
    expect(status.getAttribute('title'), '証明書の氏名は札の hover で見える').toBe('髙橋 五郎');
    await openMenu(33);
    expect(screen.queryByTestId('candidate-driver-rename-33')).toBeNull();
  });
});

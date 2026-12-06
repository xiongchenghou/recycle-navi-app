// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CustomerContact, CustomerContactManage } from '../../types';

const api = vi.hoisted(() => ({
  listContacts: vi.fn(), updateContact: vi.fn(), createContact: vi.fn(), deleteContact: vi.fn(),
  setContactHidden: vi.fn(), mergeContacts: vi.fn(),
}));
vi.mock('../../api/customers', () => ({ customerApi: api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
/* 写しの画像は監査つきで取りに行くので、ここでは置き物にする */
vi.mock('./DriverFaceThumb', () => ({ default: ({ contact }: { contact: CustomerContact }) => <span data-testid={`thumb-${contact.id}`} /> }));
vi.mock('./DriverFaceZoom', () => ({ default: () => null }));

import DriverManager from './DriverManager';

const c = (id: number, name: string, manage: CustomerContactManage = {}, over: Partial<CustomerContact> = {}): CustomerContact => ({
  id, customerId: 9, name, furigana: 'ヤマダ', birthDate: '1985-04-12', phone: '080-0000-0000', primary: false, createdAt: '', updatedAt: '',
  ...over, manage: { slipCount: 0, idDocumentCount: 1, deletable: false, duplicateOf: [], ...manage },
});
/* 偽の人名（草稿と同じく本物の客は使わない） */
const rows = [
  c(1, '高橋 一', { slipCount: 12, lastVisitDate: '2026-10-30' }),
  c(2, '山田 太郎', { slipCount: 7, lastVisitDate: '2026-10-29', duplicateOf: [3], duplicateReason: 'DOC_NO' }),
  c(3, '山田　太郎', { slipCount: 1, lastVisitDate: '2026-09-27', duplicateOf: [2], duplicateReason: 'DOC_NO' }, { phone: '080-9999-9999' }),
  c(4, '鈴木 次郎', { slipCount: 0, idDocumentCount: 0, deletable: true }, { phone: null }),
  c(5, '佐藤 三郎', { slipCount: 4, hiddenAt: '2026-10-20T10:00:00', hiddenByName: '店長' }),
];

function renderManager(over: Partial<Parameters<typeof DriverManager>[0]> = {}) {
  const props = { customerId: 9, companyName: '株式会社テスト運輸', onChanged: vi.fn(), ...over };
  render(<DriverManager {...props} />);
  return props;
}
const ids = () => screen.getAllByTestId(/^driver-manage-row-\d+$/).map(e => Number(e.dataset.testid!.split('-').pop()));

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  for (const f of Object.values(api)) f.mockReset();
  api.listContacts.mockResolvedValue({ data: rows });
  api.updateContact.mockResolvedValue({ data: rows[0] });
  api.deleteContact.mockResolvedValue({});
  api.setContactHidden.mockResolvedValue({ data: rows[0] });
  api.mergeContacts.mockResolvedValue({ data: rows[1] });
});
afterEach(() => cleanup());

describe('ドライバーの窓（V12・大王 10-31 定稿 A）', () => {
  it('左: 重複の組が上・収起した人は「全部」に出ない・絞り込みの件数', async () => {
    renderManager();
    await screen.findByTestId('driver-manage-row-2');
    expect(ids()).toEqual([2, 3, 1, 4]);
    expect(screen.getByTestId('driver-manage-filter-all').textContent).toBe('全部 4');
    expect(screen.getByTestId('driver-manage-filter-duplicate').textContent).toBe('重复 1 组');
    expect(screen.getByTestId('driver-manage-filter-missing').textContent).toBe('缺资料 1');
    expect(screen.getByTestId('driver-manage-filter-hidden').textContent).toBe('已收起 1');
    fireEvent.click(screen.getByTestId('driver-manage-filter-hidden'));
    expect(ids()).toEqual([5]);
  });

  it('⋯ から来たらその人を選んで開く', async () => {
    renderManager({ focusId: 4 });
    expect((await screen.findByTestId('driver-manage-name')).textContent).toBe('鈴木 次郎');
  });

  it('🔴 伝票・写しがある人は削除が灰色で理由を出す。無い人だけ確認 1 回で消す', async () => {
    const p = renderManager({ focusId: 1 });
    await screen.findByTestId('driver-manage-row-1');
    expect((screen.getByTestId('driver-manage-delete') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('driver-manage-delete-reason').textContent).toContain('有单据和证件照，不能删');

    fireEvent.click(screen.getByTestId('driver-manage-row-4'));
    expect((screen.getByTestId('driver-manage-delete') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('driver-manage-delete'));
    expect(api.deleteContact).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(api.deleteContact).toHaveBeenCalledWith(9, 4));
    await waitFor(() => expect(screen.queryByTestId('driver-manage-row-4')).toBeNull());
    expect(p.onChanged).toHaveBeenCalled();
  });

  it('「不再来了，收起」は伝票を消さずにしまう・収起中の人は「恢复到名单」', async () => {
    renderManager({ focusId: 1 });
    fireEvent.click(await screen.findByTestId('driver-manage-hide'));
    await waitFor(() => expect(api.setContactHidden).toHaveBeenCalledWith(9, 1, true));
    expect(api.deleteContact).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('driver-manage-filter-hidden'));
    fireEvent.click(screen.getByTestId('driver-manage-row-5'));
    expect(screen.getByTestId('driver-manage-hide').textContent).toBe('恢复到名单');
    expect(screen.getByTestId('driver-manage-notice').textContent).toContain('由 店長 收起');
  });

  it('直した欄だけ数えて保存する（前後の空白は変更に数えない）', async () => {
    renderManager({ focusId: 1 });
    const phone = await screen.findByTestId('driver-manage-input-phone');
    expect((screen.getByTestId('driver-manage-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(phone, { target: { value: ' 080-0000-0000 ' } });
    expect(screen.getByTestId('driver-manage-unsaved').textContent).toBe('');
    fireEvent.change(phone, { target: { value: '090-1111-2222' } });
    fireEvent.change(screen.getByTestId('driver-manage-input-furigana'), { target: { value: 'たかはし' } });
    expect(screen.getByTestId('driver-manage-unsaved').textContent).toBe('未保存 2 处');
    fireEvent.click(screen.getByTestId('driver-manage-save'));
    await waitFor(() => expect(api.updateContact).toHaveBeenCalledWith(9, 1, expect.objectContaining({
      name: '高橋 一', phone: '090-1111-2222', furigana: 'たかはし', birthDate: '1985-04-12' }), []));
  });

  it('フリガナ・生年月日を空にして保存すると、その 2 つを clear で名指しする（黙って元の値を残さない）', async () => {
    renderManager({ focusId: 1 });
    fireEvent.change(await screen.findByTestId('driver-manage-input-furigana'), { target: { value: ' ' } });
    fireEvent.change(screen.getByTestId('driver-manage-input-birthDate'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('driver-manage-save'));
    await waitFor(() => expect(api.updateContact).toHaveBeenCalledWith(9, 1,
      expect.objectContaining({ furigana: undefined, birthDate: undefined }), ['furigana', 'birthDate']));
  });

  it('未保存のまま別の人を押すと捨てるか聞く（黙って消さない）', async () => {
    renderManager({ focusId: 1 });
    fireEvent.change(await screen.findByTestId('driver-manage-input-phone'), { target: { value: '090' } });
    fireEvent.click(screen.getByTestId('driver-manage-row-4'));
    expect(screen.getByTestId('driver-manage-name').textContent).toBe('高橋 一');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('直しかけの値は、その人と一緒に消える（削除後に先頭の人へ写らない）', async () => {
    renderManager({ focusId: 4 });
    fireEvent.change(await screen.findByTestId('driver-manage-input-furigana'), { target: { value: 'すずき' } });
    fireEvent.click(screen.getByTestId('driver-manage-delete'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(screen.queryByTestId('driver-manage-row-4')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('driver-manage-name').textContent).toBe('山田 太郎'));
    expect((screen.getByTestId('driver-manage-input-furigana') as HTMLInputElement).value).toBe('ヤマダ');
    expect(screen.getByTestId('driver-manage-unsaved').textContent).toBe('');
  });

  it('🔴 合併: 伝票の多い方を残す既定・違う欄だけ選ぶ（既定は残す方）・入れ替えられる', async () => {
    const p = renderManager({ focusId: 3 });
    await screen.findByTestId('driver-manage-row-3');
    fireEvent.click(screen.getByTestId('driver-manage-merge'));
    expect(screen.getByTestId('driver-merge-title').textContent).toContain('山田 太郎');
    expect((screen.getByTestId('driver-merge-pick-phone-TARGET') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByTestId('driver-merge-pick-name-TARGET')).toBeNull();
    fireEvent.click(screen.getByTestId('driver-merge-pick-phone-SOURCE'));
    fireEvent.click(screen.getByTestId('driver-merge-submit'));
    await waitFor(() => expect(api.mergeContacts).toHaveBeenCalledWith(9, 2, { sourceId: 3, picks: { phone: 'SOURCE' } }));
    await waitFor(() => expect(p.onChanged).toHaveBeenCalled());
  });

  it('合併の「入れ替え」は残す方を替え、選び直しは既定へ戻す', async () => {
    renderManager({ focusId: 2 });
    fireEvent.click(await screen.findByTestId('driver-manage-merge'));
    fireEvent.click(screen.getByTestId('driver-merge-pick-phone-SOURCE'));
    fireEvent.click(screen.getByTestId('driver-merge-swap'));
    expect((screen.getByTestId('driver-merge-pick-phone-TARGET') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByTestId('driver-merge-submit'));
    await waitFor(() => expect(api.mergeContacts).toHaveBeenCalledWith(9, 3, { sourceId: 2, picks: { phone: 'TARGET' } }));
  });

  it('重複でない人は「合并重复」が灰色（釦は消えない・111）', async () => {
    renderManager({ focusId: 1 });
    await screen.findByTestId('driver-manage-row-1');
    expect((screen.getByTestId('driver-manage-merge') as HTMLButtonElement).disabled).toBe(true);
    const before = screen.getAllByRole('button').filter(b => b.closest('[data-testid="driver-manage-actions"]')).length;
    fireEvent.click(screen.getByTestId('driver-manage-row-2'));
    expect((screen.getByTestId('driver-manage-merge') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getAllByRole('button').filter(b => b.closest('[data-testid="driver-manage-actions"]')).length).toBe(before);
  });

  it('🔴 案内の段は予約（案内が無い人でも同じ枠が在る・111）', async () => {
    renderManager({ focusId: 1 });
    await screen.findByTestId('driver-manage-row-1');
    const slot = screen.getByTestId('driver-manage-notice');
    expect(slot.dataset.noJump).toBe('reserved');
    expect(slot.className).toContain('h-12');
    expect(slot.textContent).toBe('');
    fireEvent.click(screen.getByTestId('driver-manage-row-2'));
    expect(screen.getByTestId('driver-manage-notice')).toBe(slot);
    expect(slot.textContent).toContain('证件号一样');
  });

  it('開単から開いたときだけ「选为本次司机」。収起中の人は戻してから渡す', async () => {
    const onPick = vi.fn();
    renderManager({ focusId: 5, onPick });
    fireEvent.click(await screen.findByTestId('driver-manage-pick'));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 5 })));
    expect(api.setContactHidden).toHaveBeenCalledWith(9, 5, false);
    cleanup();
    renderManager({ focusId: 1 });
    await screen.findByTestId('driver-manage-row-1');
    expect(screen.queryByTestId('driver-manage-pick')).toBeNull();
  });
});

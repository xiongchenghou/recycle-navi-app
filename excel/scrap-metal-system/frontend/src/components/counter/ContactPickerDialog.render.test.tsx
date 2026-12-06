// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
const api = vi.hoisted(() => ({ listContacts: vi.fn() }));
vi.mock('../../api/customers', () => ({ customerApi: api }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
import ContactPickerDialog from './ContactPickerDialog';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); api.listContacts.mockReset(); });
afterEach(cleanup);

describe('担当者の証明書表示', () => {
  it('証明書の実際の紐付けを表示し、名刺の出典と混同しない', async () => {
    const contacts = [
      { id: 1, name: '架空 担当一', hasIdDocument: true, ocrDocumentId: null },
      { id: 2, name: '名刺のみ', hasIdDocument: false, ocrDocumentId: 80 },
      { id: 3, name: '未保存', hasIdDocument: false, ocrDocumentId: null },
    ];
    api.listContacts.mockResolvedValue({ data: contacts });
    const onPick = vi.fn();
    render(<ContactPickerDialog customerId={7} open onPick={onPick} onClose={vi.fn()} />);
    const first = await screen.findByTestId('counter-contact-pick-1');
    expect(within(first).getByText('証明書あり')).toBeTruthy();
    expect(within(first).queryByText('証明書なし')).toBeNull();
    expect(within(await screen.findByTestId('counter-contact-pick-2')).getByText('証明書なし')).toBeTruthy();
    expect(within(await screen.findByTestId('counter-contact-pick-3')).getByText('証明書なし')).toBeTruthy();
    fireEvent.click(first);
    expect(onPick).toHaveBeenCalledWith(contacts[0]);
    fireEvent.click(screen.getByTestId('counter-contact-pick-new'));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it('「不再来了，收起」でしまった司機は選べる並びに出さない（裁定 168）', async () => {
    api.listContacts.mockResolvedValue({ data: [
      { id: 1, name: '架空 来る人', hasIdDocument: true },
      { id: 2, name: '架空 しまった人', hasIdDocument: true, manage: { hiddenAt: '2026-10-31T10:00:00' } },
    ] });
    render(<ContactPickerDialog customerId={7} open onPick={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByTestId('counter-contact-pick-1')).toBeTruthy();
    expect(screen.queryByTestId('counter-contact-pick-2')).toBeNull();
    expect(screen.getByTestId('counter-contact-pick-new')).toBeTruthy();
  });

  it('旧 API が状態を返さない時は名刺から有無を推定しない', async () => {
    api.listContacts.mockResolvedValue({ data: [{ id: 1, name: '架空 担当', ocrDocumentId: 80 }] });
    render(<ContactPickerDialog customerId={7} open onPick={vi.fn()} onClose={vi.fn()} />);
    const row = await screen.findByTestId('counter-contact-pick-1');
    expect(within(row).queryByText('証明書あり')).toBeNull();
    expect(within(row).queryByText('証明書なし')).toBeNull();
    expect(within(row).getByText('証明書の保存状況は未確認')).toBeTruthy();
  });
});

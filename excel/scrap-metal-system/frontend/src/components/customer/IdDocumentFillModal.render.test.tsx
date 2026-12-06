// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = { preview: vi.fn(), fill: vi.fn() };
vi.mock('../../api/idDocumentFill', () => ({
  idDocumentFillApi: { preview: (...a: unknown[]) => api.preview(...a), fill: (...a: unknown[]) => api.fill(...a) },
  customerChangeHistoryApi: { list: vi.fn() },
}));
import IdDocumentFillModal from './IdDocumentFillModal';

afterEach(() => { cleanup(); vi.restoreAllMocks(); api.preview.mockReset(); });

describe('IdDocumentFillModal', () => {
  it('パネルを開く。未保存の選択があるまま閉じるときは確認し、取り消せば閉じない', async () => {
    api.preview.mockResolvedValue({ data: [{ field: 'name', current: '鈴木', fromDocument: '鈴木 一郎', state: 'DIFF' }] });
    const onClose = vi.fn();
    render(<IdDocumentFillModal customerId={7} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('idfill-panel')).toBeTruthy());
    const closeBtn = () => screen.getAllByRole('button').find((b) => /关闭|閉じる|Close|×/.test((b.getAttribute('aria-label') ?? '') + (b.textContent ?? '')))!;
    const native = vi.spyOn(window, 'confirm');
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    fireEvent.click(closeBtn());
    fireEvent.click(await screen.findByRole('button', { name: '返回输入' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '返回输入' })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(closeBtn());
    fireEvent.click(await screen.findByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(native).not.toHaveBeenCalled();
  });

  it('未保存の選択が無ければ確認せずに閉じる', async () => {
    api.preview.mockResolvedValue({ data: [{ field: 'name', current: '鈴木', fromDocument: '鈴木 一郎', state: 'DIFF' }] });
    const onClose = vi.fn();
    render(<IdDocumentFillModal customerId={7} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('idfill-panel')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button').find((b) => /关闭|閉じる|Close|×/.test((b.getAttribute('aria-label') ?? '') + (b.textContent ?? '')))!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: '放弃并关闭' })).toBeNull();
  });
});

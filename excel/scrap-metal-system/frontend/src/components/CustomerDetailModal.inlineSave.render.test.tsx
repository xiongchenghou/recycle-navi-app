// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';

const update = vi.hoisted(() => vi.fn());
const onCustomerUpdated = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: {
  getDetail: () => Promise.resolve({ data: {
    id: 42, name: '試験住所確認', plateNo: '3300', region: '', features: '', photo: null,
    address: '神奈川県相模原市', birthDate: '1980-01-02', idDocumentNo: '123456789012',
    /* 🔴 郵便番号と電話は<b>空にしない</b>（V111・便6）。null で置くと「運ばれている」の
       断言が「どちらも null」で空転する（`fixture-equal-to-fallback-kills-assertion`）。
       受付で埋まったこの 2 欄が、住所を直しただけで消えないことを見る */
    postalCode: '252-0000', phone: '045-000-0000',
    invoiceRegistration: 'T9234567890123', totalTransactions: 1, totalAmount: 10500,
  } }),
  getTransactions: () => Promise.resolve({ data: { list: [], total: 0 } }), update,
} }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false }) }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
import CustomerDetailModal from './CustomerDetailModal';

function deferred() {
  let resolve!: (value: { data: object }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ data: object }>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  update.mockReset().mockResolvedValue({ data: {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

/** 「編集」→ 1 欄を打つ（整块編集・大王 2026-10-25 客户页改版 ⑥） */
async function edit(label = '電話', value = '090-1234-5678') {
  render(<CustomerDetailModal customerId={42} onClose={() => {}} onCustomerUpdated={onCustomerUpdated} layerToken="test:customer" />);
  fireEvent.click(await screen.findByTestId('customer-edit'));
  const input = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  return input;
}
const editing = () => screen.queryByTestId('customer-edit-save') !== null;

describe('顧客詳細の整块編集を一度だけ保存する', () => {
  it('Enter を続けて押しても一度だけ送り、本人情報の他項目を保持する', async () => {
    const pending = deferred();
    update.mockReturnValue(pending.promise);
    const input = await edit();

    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByTestId('customer-edit-save'));

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(42, {
      profileFieldsUpdate: true, address: '神奈川県相模原市', birthDate: '1980-01-02', idDocumentNo: '123456789012',
      postalCode: '252-0000', phone: '090-1234-5678',
    });
    await act(async () => pending.resolve({ data: {} }));
    expect(onCustomerUpdated).toHaveBeenCalledTimes(1);
    expect(editing()).toBe(false);
  });

  it('いくつ欄を直しても 1 本の PUT にまとめ、次の編集でも新しい値を保存できる', async () => {
    const input = await edit();
    fireEvent.change(screen.getByLabelText('住所'), { target: { value: '神奈川県相模原市中央区試験１－２' } });
    fireEvent.click(screen.getByTestId('customer-edit-save'));
    await waitFor(() => expect(editing()).toBe(false));
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1]).toMatchObject({ phone: '090-1234-5678', address: '神奈川県相模原市中央区試験１－２' });
    expect(input.isConnected).toBe(false);

    fireEvent.click(screen.getByTestId('customer-edit'));
    const second = screen.getByLabelText('住所');
    expect((second as HTMLTextAreaElement).value).toBe('神奈川県相模原市中央区試験１－２');
    fireEvent.change(second, { target: { value: '神奈川県相模原市中央区試験３－４' } });
    fireEvent.click(screen.getByTestId('customer-edit-save'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.lastCall?.[1].address).toBe('神奈川県相模原市中央区試験３－４');
    expect(update.mock.lastCall?.[1].phone).toBe('090-1234-5678');
  });

  it('住所（2 行）の Enter は保存しない（改行は打てる）', async () => {
    const input = await edit('住所', '神奈川県相模原市中央区');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(update).not.toHaveBeenCalled();
    expect(editing()).toBe(true);
  });

  it('保存失敗後は入力を残して編集のまま再試行でき、送っている間は重ねて送らない', async () => {
    const failed = deferred();
    update.mockReturnValueOnce(failed.promise);
    const input = await edit();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => failed.reject(new Error('temporary outage')));

    const retry = screen.getByLabelText('電話') as HTMLInputElement;
    expect(retry.value).toBe('090-1234-5678');
    expect(retry.disabled).toBe(false);
    fireEvent.keyDown(retry, { key: 'Enter' });
    await waitFor(() => expect(editing()).toBe(false));
    expect(update).toHaveBeenCalledTimes(2);
    expect(onCustomerUpdated).toHaveBeenCalledTimes(1);
  });

  it('何も変えずに保存したら送らずに只読へ戻る', async () => {
    const input = await edit('電話', '045-000-0000');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(update).not.toHaveBeenCalled();
    expect(editing()).toBe(false);
  });

  it('日本語変換を確定する Enter は保存せず、その後の Enter で保存する', async () => {
    const input = await edit();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(update).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  });

  it('Escape で取り消して破棄すると送らず、元の値の只読へ戻る', async () => {
    const input = await edit();
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(within(screen.getByRole('dialog', { name: '未保存の入力があります' })).getByRole('button', { name: '破棄して移動' }));
    expect(update).not.toHaveBeenCalled();
    expect(editing()).toBe(false);
    expect(screen.getByTestId('customer-profile-card').textContent).toContain('045-000-0000');
  });

  describe('生年月日の打ちかけを、焦点を奪わない釦で保存する（A 査読 #1326）', () => {
    /** 実物の鼠标の順番。保存釦は mousedown を preventDefault するので blur は来ない */
    const mouseClick = (el: HTMLElement) => {
      fireEvent.pointerDown(el);
      fireEvent.mouseDown(el);
      fireEvent.pointerUp(el);
      fireEvent.mouseUp(el);
      fireEvent.click(el);
    };
    const typeBirth = async (text: string) => {
      render(<CustomerDetailModal customerId={42} onClose={() => {}} onCustomerUpdated={onCustomerUpdated} layerToken="test:customer-detail" />);
      fireEvent.click(await screen.findByTestId('customer-edit'));
      const input = screen.getByLabelText('生年月日', { selector: 'input' }) as HTMLInputElement;
      input.focus();
      fireEvent.change(input, { target: { value: text } });
      return input;
    };

    it.each(['1975/3/1', 'S50.3.1', '1975/03/1'])('%s は鼠标の保存で送られる', async (text) => {
      const input = await typeBirth(text);
      expect(document.activeElement).toBe(input);
      mouseClick(screen.getByTestId('customer-edit-save'));
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      expect(update.mock.calls[0][1]).toMatchObject({ birthDate: '1975-03-01' });
    });

    it('読めない字は送らず閉じず、赤枠のまま編集に留まり、直せば保存できる', async () => {
      const input = await typeBirth('2026/13/45');
      mouseClick(screen.getByTestId('customer-edit-save'));
      await act(async () => { await Promise.resolve(); });
      expect(update).not.toHaveBeenCalled();
      expect(editing()).toBe(true);
      expect(input.getAttribute('aria-invalid')).toBe('true');

      fireEvent.change(input, { target: { value: '1975/3/1' } });
      mouseClick(screen.getByTestId('customer-edit-save'));
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    });

    it('読めない字のまま「やめる」で閉じれば、次の編集は誤りを引きずらない', async () => {
      await typeBirth('2026/13/45');
      mouseClick(screen.getByTestId('customer-edit-save'));
      mouseClick(screen.getByTestId('customer-edit-cancel'));
      await waitFor(() => expect(editing()).toBe(false));
      fireEvent.click(screen.getByTestId('customer-edit'));
      mouseClick(screen.getByTestId('customer-edit-save'));
      await waitFor(() => expect(editing()).toBe(false));
    });

    it('打ちかけの有効な日付で「やめる」を押すと未保存として尋ねる', async () => {
      await typeBirth('1975/3/1');
      mouseClick(screen.getByTestId('customer-edit-cancel'));
      expect(await screen.findByText('未保存の入力があります', { exact: false })).toBeTruthy();
    });
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CounterContactInfoDialog from './CounterContactInfoDialog';
import { useLayoutStore } from '../../stores/useLayoutStore';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/counter', () => ({ getCounterContactInfo: api.get, postCounterContactCorrection: api.post }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const VIEW = {
  customerId: 7,
  declared: { name: '架空 太朗', address: '旧住所', phone: '' },
  correction: null,
  master: { name: '架空 太朗', address: '旧住所', phone: '045-000-1111' },
};

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.clearAllMocks(); api.get.mockResolvedValue(VIEW); });
afterEach(cleanup);

describe('客户资料弹窗（⑦）', () => {
  it('初期値を出し、直して押した保存だけが POST する（主档と違う項目＋expected）', async () => {
    api.post.mockResolvedValue({ customer: { name: '架空 太郎', address: '旧住所', phone: '045-000-1111' } });
    const onSaved = vi.fn();
    render(<CounterContactInfoDialog sessionId="s1" onSaved={onSaved} onClose={vi.fn()} />);
    const name = await screen.findByTestId('counter-contact-name') as HTMLInputElement;
    expect(name.value).toBe('架空 太朗');
    expect(api.post).not.toHaveBeenCalled();                       // 開いただけでは書かない
    expect((screen.getByTestId('counter-contact-save') as HTMLButtonElement).disabled).toBe(true);   // 変更なし
    fireEvent.change(name, { target: { value: '架空 太郎' } });
    fireEvent.click(screen.getByTestId('counter-contact-save'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('s1', { expectedName: '架空 太朗', expectedAddress: '旧住所', expectedPhone: '045-000-1111', name: '架空 太郎' });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ name: '架空 太郎', address: '旧住所', phone: '045-000-1111' }));
  });

  it('お客様が未確定なら保存できず、案内を出す', async () => {
    api.get.mockResolvedValue({ ...VIEW, customerId: null });
    render(<CounterContactInfoDialog sessionId="s1" onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByText('先にお客様を確定してください')).toBeTruthy();
    fireEvent.change(screen.getByTestId('counter-contact-name'), { target: { value: '別名' } });
    expect((screen.getByTestId('counter-contact-save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('署名・台帳は署名時の値のままだという注記が出る', async () => {
    render(<CounterContactInfoDialog sessionId="s1" onSaved={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findByTestId('counter-contact-notice')).textContent).toContain('法定台帳');
  });

  it('主档の今の値が入力と違うときは併記する（保存で何が変わるかが見える）', async () => {
    api.get.mockResolvedValue({ ...VIEW, declared: { name: '架空 太郎', address: '旧住所', phone: '' }, master: { name: '架空 太朗', address: '旧住所', phone: '045-000-1111' }, correction: { fields: { name: '架空 太郎' } } });
    render(<CounterContactInfoDialog sessionId="s1" onSaved={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findByTestId('counter-contact-name-master')).textContent).toContain('架空 太朗');
    expect(screen.queryByTestId('counter-contact-address-master')).toBeNull();   // 同じなら出さない
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SlipCustomerCorrectionPanel from './SlipCustomerCorrectionPanel';
import { slipCustomerApi } from '../../api/slipCustomer';

/**
 * 開単の「✎ 修正」面板（大王 2026-10-27・D 草稿 ②）: 証明書の原文は只読（壊れた読みは赤）・
 * 勾選した欄だけ送る（勾選していない欄は null＝触らない・裁定 4）・署名済みは黄色で言うが止めない。
 */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => p ? `${k}${JSON.stringify(p)}` : k, lang: 'ja-JP', setLang: () => {} }) }));
vi.mock('../../api/slipCustomer', () => ({ slipCustomerApi: { getCorrection: vi.fn(), postCorrection: vi.fn() } }));
const getCorrection = vi.mocked(slipCustomerApi.getCorrection);
const postCorrection = vi.mocked(slipCustomerApi.postCorrection);

const preview = {
  customerId: 7, corporate: false, hasDocument: true,
  docName: '|姓名 平成元年1月1日生', docAddress: '合成県合成市1-1',
  name: '|姓名 平成元年1月1日生', address: '合成県合成市1-1', phone: '',
};
let anchor: HTMLDivElement;
beforeEach(() => {
  anchor = document.createElement('div');
  document.body.appendChild(anchor);
  getCorrection.mockResolvedValue({ data: preview } as never);
  postCorrection.mockResolvedValue({ data: { customer: { id: 7, name: '合成 太郎' }, changed: ['name'], oldName: preview.name, at: '2026-10-27T10:05:00' } } as never);
});
afterEach(() => { cleanup(); anchor.remove(); vi.clearAllMocks(); });

const mount = (over: Partial<Parameters<typeof SlipCustomerCorrectionPanel>[0]> = {}) => {
  const onSaved = vi.fn();
  render(<SlipCustomerCorrectionPanel customerId={7} slipId={null} counterSessionId={null} signed={false}
    getAnchor={() => anchor} onClose={() => {}} onSaved={onSaved} {...over} />);
  return { onSaved };
};

describe('SlipCustomerCorrectionPanel', () => {
  it('🔴 壊れた読みは赤（data-broken）・電話は証明書に無いと言う・最初は何も勾選されず保存できない', async () => {
    mount();
    const src = await screen.findByTestId('slip-fix-source-name');
    expect(src.getAttribute('data-broken')).toBe('true');
    expect(screen.getByTestId('slip-fix-source-phone').textContent).toBe('slipFix.noPhoneOnDoc');
    expect((screen.getByTestId('slip-fix-save') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('slip-fix-signed')).toBeNull();
  });
  it('🔴 打ち直した欄だけ送る（住所・電話は null＝触らない）・expected は開いた時の主档', async () => {
    const { onSaved } = mount();
    fireEvent.change(await screen.findByTestId('slip-fix-input-name'), { target: { value: '合成 太郎' } });
    expect((screen.getByTestId('slip-fix-check-name') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId('slip-fix-old-name').textContent).toContain(preview.name);
    fireEvent.click(screen.getByTestId('slip-fix-save'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(postCorrection).toHaveBeenCalledWith(7, expect.objectContaining({
      name: '合成 太郎', address: null, phone: null,
      expectedName: preview.name, expectedAddress: preview.address, expectedPhone: '',
    }));
  });
  it('🔴 勾選を外せば打った字があっても送らない', async () => {
    mount();
    fireEvent.change(await screen.findByTestId('slip-fix-input-address'), { target: { value: '別の住所' } });
    fireEvent.click(screen.getByTestId('slip-fix-check-address'));
    expect((screen.getByTestId('slip-fix-save') as HTMLButtonElement).disabled).toBe(true);
  });
  it('署名済みは黄色で言う（直すのは止めない）', async () => {
    mount({ signed: true });
    expect(await screen.findByTestId('slip-fix-signed')).toBeTruthy();
    fireEvent.change(await screen.findByTestId('slip-fix-input-name'), { target: { value: '合成 太郎' } });
    expect((screen.getByTestId('slip-fix-save') as HTMLButtonElement).disabled).toBe(false);
  });
  it('保存に失敗したら面板に理由を出し、閉じない', async () => {
    postCorrection.mockRejectedValueOnce(new Error('x'));
    const { onSaved } = mount();
    fireEvent.change(await screen.findByTestId('slip-fix-input-name'), { target: { value: '合成 太郎' } });
    fireEvent.click(screen.getByTestId('slip-fix-save'));
    expect(await screen.findByTestId('slip-fix-save-error')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

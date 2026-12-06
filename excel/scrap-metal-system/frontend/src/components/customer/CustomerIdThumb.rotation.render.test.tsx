// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { useLayoutStore } from '../../stores/useLayoutStore';
const api = vi.hoisted(() => ({ image: vi.fn(), get: vi.fn(), retry: vi.fn(), copy: vi.fn() }));
vi.mock('../../api/idDocuments', async original => ({ ...await original<object>(), idDocumentIntakeApi: {
  image: api.image, getOcr: api.get, retryOcr: api.retry,
} }));
import CustomerIdThumb from './CustomerIdThumb';
import { __clearCounterIdThumbCacheForTest } from '../../hooks/useCounterIdThumb';
const image = (bytes: string) => ({ data: { mime: 'image/png', imageBase64: btoa(bytes) } });
const sha = (bytes: string) => createHash('sha256').update(Buffer.from(bytes,'binary')).digest('hex');
const url = (bytes: string) => `data:image/png;base64,${btoa(bytes)}`;
const oldBytes = atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNgYGD4//8/AAYBAv4CsjmuAAAAAElFTkSuQmCC');
const uprightBytes = atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4//8/AwMDAA74Av7Ji4P1AAAAAElFTkSuQmCC');
const nextBytes = atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNg+M/AwPAfAAYBAf9d/01yAAAAAElFTkSuQmCC');
const result = (id: number, bytes: string, name = '合成 正立姓名') => ({ data: {
  intakeId: id, sha256: sha(bytes), ocrStatus: 'DONE', fields: { name },
} });
const changed = { isAxiosError: true, response: { status: 409, data: { code: 'IMAGE_CHANGED' } } };
beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  __clearCounterIdThumbCacheForTest(); useLayoutStore.setState({ locale: 'ja-JP' });
  vi.stubGlobal('crypto', webcrypto); vi.stubGlobal('navigator', { clipboard: { writeText: api.copy } });
  api.copy.mockResolvedValue(undefined);
  api.image.mockResolvedValueOnce(image(oldBytes)).mockResolvedValue(image(uprightBytes));
  api.get.mockResolvedValueOnce({ data: { ...result(7, oldBytes).data, ocrStatus: 'PENDING', fields: undefined } })
    .mockRejectedValueOnce(changed).mockResolvedValue(result(7, uprightBytes));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('locked slip document loading', () => {
  it.each([403, 404])('keeps the %s retry clickable inside a pointer-disabled customer card', async status => {
    api.image.mockReset().mockRejectedValue({ isAxiosError: true, response: { status } });
    const { container } = render(<><style>{'.pointer-events-none { pointer-events: none; } .pointer-events-auto { pointer-events: auto; }'}</style>
      <div className="pointer-events-none"><input value="合成の客" disabled readOnly /><CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} /></div></>);
    const retry = await screen.findByTestId('customer-id-thumb');
    expect(getComputedStyle(retry).pointerEvents).toBe('auto');
    expect(screen.queryByTestId('customer-id-large')).toBeNull();
    fireEvent.click(retry);
    await screen.findByTestId('intake-image-error');
    expect(api.image).toHaveBeenCalledTimes(2);
    api.image.mockResolvedValue(image(uprightBytes));
    fireEvent.click(screen.getByTestId('intake-image-retry'));
    await waitFor(() => expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe(url(uprightBytes)));
    expect(container.querySelector('input')).toHaveProperty('disabled', true);
    expect(api.image).toHaveBeenLastCalledWith(7);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.retry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /閉じる/ }));
    expect(screen.queryByTestId('customer-id-large')).toBeNull();
  });
});
describe('OCR rotation changes the stored image without changing its intake', () => {
  it('loads the upright current image after PENDING becomes IMAGE_CHANGED and copies only its matching OCR', async () => {
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="receipt-7" />);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));
    await screen.findByText('証明書を読み取り中です…');
    await screen.findByDisplayValue('合成 正立姓名', {}, { timeout: 4000 });
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe(url(uprightBytes));
    expect(api.image).toHaveBeenCalledTimes(2);
    expect(api.get).toHaveBeenLastCalledWith(7, { sessionId: 'receipt-7', expectedSha256: sha(uprightBytes) });
    fireEvent.click(screen.getByTestId('intake-ocr-copy-name'));
    await waitFor(() => expect(api.copy).toHaveBeenCalledWith('合成 正立姓名'));
    expect(api.retry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /閉じる/ }));
    fireEvent.click(screen.getByTestId('customer-id-thumb'));
    await screen.findByDisplayValue('合成 正立姓名');
    expect(api.image).toHaveBeenCalledTimes(2); // The rotated source, not A, is now cached.
  });
  it('never treats an ownership conflict as permission to switch images', async () => {
    api.get.mockReset().mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: 'OWNER_CHANGED' } } });
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="receipt-7" />);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));
    await screen.findByTestId('intake-ocr-error');
    expect(api.image).toHaveBeenCalledTimes(1); expect(api.retry).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue('合成 正立姓名')).toBeNull();
  });
  it('clears the obsolete image and offers retry if loading the upright source fails', async () => {
    api.image.mockReset().mockResolvedValueOnce(image(oldBytes)).mockRejectedValueOnce(new Error('synthetic 503')).mockResolvedValue(image(uprightBytes));
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="receipt-7" />);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));await screen.findByTestId('intake-ocr-refresh');
    fireEvent.click(screen.getByTestId('intake-ocr-refresh'));await screen.findByTestId('intake-image-error');
    expect(screen.queryByTestId('customer-id-large')).toBeNull();
    expect(screen.queryByDisplayValue('合成 正立姓名')).toBeNull();
    fireEvent.click(screen.getByTestId('intake-image-retry'));await screen.findByDisplayValue('合成 正立姓名');
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe(url(uprightBytes));
    expect(api.retry).not.toHaveBeenCalled();
  });
  it('ignores a late OCR response for A after the viewer has recovered to upright source B', async () => {
    let finishOld!:(value:unknown)=>void;
    api.get.mockReset().mockResolvedValueOnce({data:{...result(7,oldBytes).data,ocrStatus:'PENDING',fields:undefined}})
      .mockImplementationOnce(()=>new Promise(resolve=>{finishOld=resolve;})).mockRejectedValueOnce(changed).mockResolvedValue(result(7,uprightBytes));
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="receipt-7" />);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));await screen.findByTestId('intake-ocr-refresh');
    await waitFor(()=>expect(api.get).toHaveBeenCalledTimes(2),{timeout:3000});
    fireEvent.click(screen.getByTestId('intake-ocr-refresh'));await screen.findByDisplayValue('合成 正立姓名');
    await act(async()=>{finishOld(result(7,oldBytes,'合成 古い姓名'));});
    expect(screen.queryByDisplayValue('合成 古い姓名')).toBeNull();
    expect(screen.getByDisplayValue('合成 正立姓名')).toBeTruthy();
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe(url(uprightBytes));
  });
  it('closes the old receipt while its upright image is loading and never inserts it into the next visitor', async () => {
    let finishImage!:(value:unknown)=>void;
    api.image.mockReset().mockResolvedValueOnce(image(oldBytes))
      .mockImplementationOnce(()=>new Promise(resolve=>{finishImage=resolve;})).mockResolvedValue(image(nextBytes));
    api.get.mockReset().mockResolvedValueOnce({data:{...result(7,oldBytes).data,ocrStatus:'PENDING',fields:undefined}})
      .mockRejectedValueOnce(changed).mockResolvedValue(result(8,nextBytes,'合成 次の姓名'));
    const view=render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} sessionId="receipt-7" />);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));await screen.findByTestId('intake-ocr-refresh');
    fireEvent.click(screen.getByTestId('intake-ocr-refresh'));await screen.findByTestId('intake-image-refreshing');
    view.rerender(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 8 }} sessionId="receipt-8" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));await screen.findByDisplayValue('合成 次の姓名');
    await act(async()=>{finishImage(image(uprightBytes));});
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe(url(nextBytes));
    expect(screen.queryByDisplayValue('合成 正立姓名')).toBeNull();
    expect(api.get).toHaveBeenLastCalledWith(8,{sessionId:'receipt-8',expectedSha256:sha(nextBytes)});
  });

  it('still offers current-image retry after the operator closes a failed refresh', async () => {
    api.image.mockReset().mockResolvedValueOnce(image(oldBytes)).mockRejectedValueOnce(new Error('synthetic 503')).mockResolvedValue(image(uprightBytes));
    render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="receipt-7"/>);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));await screen.findByTestId('intake-ocr-refresh');
    fireEvent.click(screen.getByTestId('intake-ocr-refresh'));await screen.findByTestId('intake-image-error');
    fireEvent.click(screen.getByRole('button',{name:/閉じる/}));
    fireEvent.click(screen.getByTestId('customer-id-thumb'));await screen.findByDisplayValue('合成 正立姓名');
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe(url(uprightBytes));
  });
  it('bounds automatic refetches when the image keeps changing and resumes only on explicit retry', async () => {
    api.get.mockReset().mockRejectedValue(changed);
    render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="receipt-7"/>);
    fireEvent.click(await screen.findByTestId('customer-id-thumb'));await screen.findByTestId('intake-image-error');
    expect(api.image).toHaveBeenCalledTimes(3);expect(api.get).toHaveBeenCalledTimes(3);
    api.get.mockResolvedValue(result(7,uprightBytes));fireEvent.click(screen.getByTestId('intake-image-retry'));
    await screen.findByDisplayValue('合成 正立姓名');expect(api.image).toHaveBeenCalledTimes(4);expect(api.retry).not.toHaveBeenCalled();
  });

});

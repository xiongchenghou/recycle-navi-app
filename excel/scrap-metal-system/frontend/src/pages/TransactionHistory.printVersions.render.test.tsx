// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { AxiosHeaders, type AxiosResponse } from 'axios';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { layerTokens, resetLayerStack } from '../utils/layerStack';
import type { Slip } from '../types';

const get = vi.hoisted(() => vi.fn());
const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const downloadPdf = vi.hoisted(() => vi.fn());
vi.mock('../api/client', async original => ({ ...await original<typeof import('../api/client')>(), default: { get } }));
vi.mock('../api/slips', () => ({ slipApi: { searchPaged, getById, downloadPdf,
  auditLogs: vi.fn().mockResolvedValue({ data: [] }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }),
} }));
vi.mock('../api/customers', () => ({ customerApi: {
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }), getDetail: vi.fn().mockRejectedValue(new Error('n/a')),
  getTransactions: vi.fn().mockResolvedValue({ data: { list: [], total: 0 } }),
} }));
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('n/a')) },
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
import TransactionHistory from './TransactionHistory';

const slipA: Slip = {
  id: 1, slipNo: 90037, transactionDate: '2026-10-03T09:00:00+09:00',
  customerName: '合成A', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  totalNetWeight: 1, totalAmount: 1225, taxAmount: 111, slipType: 'PURCHASE',
  status: 'PRINTED', printedAt: '2026-10-03T09:01:00+09:00', ledgerConfirmedAt: null,
  paymentMethod: 'CASH', customerHasPhoto: false, items: [],
};
const slipB: Slip = { ...slipA, id: 2, slipNo: 90038, customerName: '合成B', slipType: 'SALE' };
function response<T>(data: T, headers: Record<string, string> = {}): AxiosResponse<T> {
  return { data, headers: new AxiosHeaders(headers), status: 200, statusText: 'OK', config: { headers: new AxiosHeaders() } };
}
const versions = (v = 1) => [v + 1, v].map(version => ({ version, source: 'FROZEN_SNAPSHOT', createdAt: '2026-10-03 09:01:00', slipType: 'PURCHASE' }));
const pdf = (v = 1) => response(new Blob(['%PDF-synthetic'], { type: 'application/pdf' }), {
  'content-type': 'application/pdf', 'x-pdf-source': 'FROZEN_SNAPSHOT', 'x-pdf-snapshot-version': String(v),
});
function deferred<T>() {
  let resolve!: (data: T) => void;
  const promise = new Promise<T>(res => { resolve = res; });
  return { promise, resolve };
}
const createUrl = vi.fn(() => 'blob:version-pdf');
let anchorClick: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.clearAllMocks(); resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  useSlipTabStore.setState({ tabs: [], activeTabId: undefined });
  searchPaged.mockResolvedValue(response({ list: [slipA, slipB], total: 2, totalPages: 1, page: 1, size: 20 }));
  getById.mockImplementation(async (id: number) => response(id === 1 ? slipA : slipB));
  get.mockImplementation(async (url: string) => {
    const parts = url.split('/');
    return url.endsWith('/pdf') ? pdf(Number(parts[parts.length - 2])) : response(versions());
  });
  downloadPdf.mockResolvedValue(pdf(2));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = createUrl; static revokeObjectURL = vi.fn(); });
  anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); resetLayerStack(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function Back() { const navigate = useNavigate(); return <button onClick={() => navigate(-1)}>TEST browser back</button>; }
async function setup() {
  render(<MemoryRouter><Back /><TransactionHistory /></MemoryRouter>);
  const buttons = await screen.findAllByTitle('詳細');
  fireEvent.click(buttons[0]);
  const detail = await screen.findByRole('dialog', { name: /伝票.*90037/ });
  return { detail, buttons };
}
async function openVersions() {
  const opener = screen.getByRole('button', { name: '保存した印刷版' });
  opener.focus(); fireEvent.click(opener);
  await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
  return opener;
}

it.each(['OPERATOR', 'ADMIN'] as const)('ordinary %s explicitly opens saved versions with the existing PDF scope', async role => {
  useAuthStore.setState({ role });
  const { detail } = await setup();
  expect(get).not.toHaveBeenCalled();
  expect(within(detail).getByRole('button', { name: /^PDF$/ })).toBeTruthy();
  expect(within(detail).getByRole('button', { name: '印刷' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '取引種別の影響' })).toBeNull();
  await openVersions();
  expect(get).toHaveBeenCalledExactlyOnceWith('/slips/1/print-snapshots', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  await screen.findByText(/第1版のダウンロードを開始しました/);
  expect(get.mock.calls[1][0]).toBe('/slips/1/print-snapshots/1/pdf');
  expect(anchorClick).toHaveBeenCalledOnce();
  expect(downloadPdf).not.toHaveBeenCalled();
});

it.each(['Escape', 'close', 'backdrop', 'back'] as const)('%s closes the version layer only; stable mounting permits reopening then back', async how => {
  await setup(); const opener = await openVersions();
  expect(layerTokens()).toEqual(['history:slip', 'history:printVersions']);
  const modal = screen.getByRole('dialog', { name: '保存した印刷版' });
  if (how === 'Escape') fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  if (how === 'close') fireEvent.click(within(modal).getByRole('button', { name: '閉じる' }));
  if (how === 'backdrop') fireEvent.click(modal.parentElement!.querySelector('.system-modal__backdrop')!);
  if (how === 'back') fireEvent.click(screen.getByRole('button', { name: 'TEST browser back' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull());
  expect(screen.getByRole('dialog', { name: /伝票.*90037/ })).toBeTruthy();
  expect(document.activeElement).toBe(opener);
  expect(layerTokens()).toEqual(['history:slip']);
  await openVersions();
  fireEvent.click(screen.getByRole('button', { name: 'TEST browser back' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull());
  expect(screen.getByRole('dialog', { name: /伝票.*90037/ })).toBeTruthy();
});

it('closing the real parent cancels a pending list and cannot revive that old lease', async () => {
  const { detail } = await setup();
  const pending = deferred<AxiosResponse<unknown>>(); get.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole('button', { name: '保存した印刷版' }));
  expect(screen.getByText('保存した印刷版を取得しています…')).toBeTruthy();
  const signal = get.mock.calls[0][1].signal as AbortSignal;
  fireEvent.click(within(detail).getByRole('button', { name: '閉じる' }));
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(response(versions(90))));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(layerTokens()).toEqual([]);
  fireEvent.click(screen.getAllByTitle('詳細')[0]);
  await screen.findByRole('dialog', { name: /伝票.*90037/ });
  expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull();
  await openVersions();
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('第90版')).toBeNull();
});

it('A→B→A detail changes revoke a pending download before it can create a file', async () => {
  const { buttons } = await setup(); await openVersions();
  const pending = deferred<AxiosResponse<Blob>>(); get.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  const signal = get.mock.calls[1][1].signal as AbortSignal;
  fireEvent.click(buttons[1]);
  await screen.findByRole('dialog', { name: /伝票.*90038/ });
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull();
  fireEvent.click(buttons[0]); await screen.findByRole('dialog', { name: /伝票.*90037/ });
  expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull();
  await act(async () => pending.resolve(pdf()));
  expect(createUrl).not.toHaveBeenCalled();
  fireEvent.click(buttons[1]); await screen.findByRole('dialog', { name: /伝票.*90038/ });
  await openVersions();
  expect(get.mock.calls[get.mock.calls.length - 1][0]).toBe('/slips/2/print-snapshots');
  expect(downloadPdf).not.toHaveBeenCalled();
});

it('the old PDF button still uses its old download path and does not open saved-version reads', async () => {
  const { detail } = await setup();
  fireEvent.click(within(detail).getByRole('button', { name: /^PDF$/ }));
  await waitFor(() => expect(anchorClick).toHaveBeenCalledOnce());
  expect(downloadPdf).toHaveBeenCalledExactlyOnceWith(1);
  expect(get).not.toHaveBeenCalled();
});

it('a VOID detail keeps the old restore/print gates and may only list saved metadata', async () => {
  getById.mockResolvedValueOnce(response({ ...slipA, status: 'VOID' }));
  const { detail } = await setup();
  expect(within(detail).queryByRole('button', { name: /^PDF$/ })).toBeNull();
  expect(within(detail).getByRole('button', { name: /復元/ })).toBeTruthy();
  await openVersions();
  expect(get.mock.calls[0][0]).toBe('/slips/1/print-snapshots');
  expect(downloadPdf).not.toHaveBeenCalled();
});

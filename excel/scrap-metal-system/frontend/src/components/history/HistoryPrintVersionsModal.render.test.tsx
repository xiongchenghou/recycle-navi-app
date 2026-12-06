// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { slipPrintSnapshotsApi } from '../../api/slipPrintSnapshots';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { isTopLayer, layerTokens, resetLayerStack } from '../../utils/layerStack';
import Modal from '../ui/Modal';
import HistoryPrintVersionsModal from './HistoryPrintVersionsModal';

vi.mock('../../api/slipPrintSnapshots', () => ({ slipPrintSnapshotsApi: { list: vi.fn(), download: vi.fn() } }));
const list = vi.mocked(slipPrintSnapshotsApi.list);
const download = vi.mocked(slipPrintSnapshotsApi.download);
const row = (version = 1) => ({ version, createdAt: '2026-09-18 12:01:02', source: 'FROZEN_SNAPSHOT', slipType: 'PURCHASE' });
function response<T>(data: T, headers: Record<string, string> = {}): AxiosResponse<T> {
  return { data, headers: new AxiosHeaders(headers), status: 200, statusText: 'OK', config: { headers: new AxiosHeaders() } };
}
const pdf = (version = 1, headers: Record<string, string> = {}) => response(new Blob(['%PDF-test'], { type: 'application/pdf' }), {
  'x-pdf-source': 'FROZEN_SNAPSHOT', 'x-pdf-snapshot-version': String(version), 'content-type': 'application/pdf',
  'content-disposition': 'attachment; filename="saved-name.pdf"', ...headers,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
let setSlip!: (id: number | null) => void;
let navigateBack!: () => void;
let locationLayers: unknown;
const parentClose = vi.fn();
function Host() {
  const [id, setId] = useState<number | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  setSlip = setId;
  navigateBack = () => navigate(-1);
  locationLayers = (location.state as { __layers?: string[] } | null)?.__layers;
  useBackClosesLayer({ isOpen: true, token: 'history:slip', onClose: () => { if (isTopLayer('history:slip')) parentClose(); } });
  return <>
    <Modal title="伝票詳細" onClose={() => { if (isTopLayer('history:slip')) parentClose(); }}>
      <button onClick={() => setId(7)}>保存版を開く</button>
    </Modal>
    <HistoryPrintVersionsModal slipId={id} onClose={() => setId(null)} />
  </>;
}
const createUrl = vi.fn(() => 'blob:saved-pdf');
const revokeUrl = vi.fn();
let anchorClick: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.clearAllMocks();
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  list.mockResolvedValue(response([row(2), row(1)]));
  download.mockResolvedValue(pdf());
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createUrl;
    static revokeObjectURL = revokeUrl;
  });
  anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); resetLayerStack(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function open() {
  render(<MemoryRouter><Host /></MemoryRouter>);
  const opener = screen.getByRole('button', { name: '保存版を開く' });
  opener.focus();
  fireEvent.click(opener);
  await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
  return opener;
}

it('lists saved time/completeness, explicitly downloads v1 instead of newest v2, using the safe server name', async () => {
  await open();
  expect(screen.getAllByText('保存日時：2026-09-18 12:01:02')).toHaveLength(2);
  expect(screen.getByText(/当時のPDFファイルそのものではありません/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  await screen.findByText(/第1版のダウンロードを開始しました/);
  expect(download).toHaveBeenCalledExactlyOnceWith(7, 1, expect.any(AbortSignal));
  expect(anchorClick).toHaveBeenCalledOnce();
  expect(anchorClick.mock.instances[0].download).toBe('saved-name.pdf');
  expect(revokeUrl).not.toHaveBeenCalled();
});

it.each(['Escape', 'close', 'backdrop', 'back'] as const)('%s closes only the inner layer, returns focus, and reclaims the router marker', async how => {
  const opener = await open();
  expect(layerTokens()).toEqual(['history:slip', 'history:printVersions']);
  if (how === 'Escape') fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  if (how === 'close') fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
  if (how === 'backdrop') fireEvent.click(document.querySelectorAll('.system-modal__backdrop')[1]);
  if (how === 'back') act(() => navigateBack());
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull());
  expect(parentClose).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: '伝票詳細' })).toBeTruthy();
  expect(document.activeElement).toBe(opener);
  expect(layerTokens()).toEqual(['history:slip']);
  await waitFor(() => expect(locationLayers).toEqual(['history:slip']));
  fireEvent.click(opener);
  await screen.findByRole('dialog', { name: '保存した印刷版' });
  expect(layerTokens()).toEqual(['history:slip', 'history:printVersions']);
  act(() => navigateBack());
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '保存した印刷版' })).toBeNull());
  expect(parentClose).not.toHaveBeenCalled();
});

it('unknown sources are disabled, missing saved time stays unknown, and an empty list stays empty', async () => {
  list.mockResolvedValue(response([{ ...row(), source: 'UNKNOWN', createdAt: null }]));
  render(<MemoryRouter><HistoryPrintVersionsModal slipId={7} onClose={vi.fn()} /></MemoryRouter>);
  const button = await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('保存日時：不明')).toBeTruthy();
  fireEvent.click(button);
  expect(download).not.toHaveBeenCalled();
  cleanup();
  list.mockResolvedValue(response([]));
  render(<MemoryRouter><HistoryPrintVersionsModal slipId={8} onClose={vi.fn()} /></MemoryRouter>);
  await screen.findByText('保存した印刷版はありません。');
  expect(download).not.toHaveBeenCalled();
});

it('読み込み前の一瞬に「保存した印刷版はありません」と出さない（空は取得し終えてから）', async () => {
  const pending = deferred<AxiosResponse<unknown>>();
  let textWhenRequestStarts = '';
  // list() は最初の描画（commit）のあと、まだ loading へ切り替わる前に呼ばれる。その瞬間の画面を控える
  list.mockImplementation(() => { textWhenRequestStarts = document.body.textContent ?? ''; return pending.promise; });
  render(<MemoryRouter><HistoryPrintVersionsModal slipId={7} onClose={vi.fn()} /></MemoryRouter>);
  expect(textWhenRequestStarts).not.toContain('保存した印刷版はありません。');
  expect(screen.queryByText('保存した印刷版はありません。')).toBeNull();
  await act(async () => { pending.resolve(response([])); await pending.promise; });
  await screen.findByText('保存した印刷版はありません。');
});

it.each([409, 404, 403, 500])('HTTP %i displays a failure, can reload the list, and never starts a file', async status => {
  await open();
  download.mockRejectedValue(new AxiosError('private', undefined, undefined, undefined, { ...response(null), status }));
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('private')).toBeNull();
  expect(createUrl).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '版一覧を再取得' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(list).toHaveBeenCalledTimes(2);
});

it('list failure is retryable and does not look like an empty archive', async () => {
  list.mockRejectedValueOnce(new Error('offline'));
  render(<MemoryRouter><HistoryPrintVersionsModal slipId={7} onClose={vi.fn()} /></MemoryRouter>);
  await screen.findByRole('alert');
  expect(screen.queryByText('保存した印刷版はありません。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '版一覧を再取得' }));
  await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
});

it.each([
  { 'x-pdf-source': 'CURRENT_RECORD' }, { 'x-pdf-source': 'UNKNOWN' },
  { 'x-pdf-snapshot-version': '2' }, { 'content-type': 'text/html' },
] as Record<string, string>[])('rejects a response that does not prove the selected frozen PDF: %j', async headers => {
  await open();
  download.mockResolvedValue(pdf(1, headers));
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  await screen.findByText(/ダウンロードを中止しました/);
  expect(createUrl).not.toHaveBeenCalled();
  expect(screen.queryByText(/ダウンロードを開始しました/)).toBeNull();
});

it('two rapid clicks make one request; unsafe filenames fall back to the selected version', async () => {
  await open();
  const pending = deferred<AxiosResponse<Blob>>();
  download.mockReturnValue(pending.promise);
  const button = screen.getByRole('button', { name: '第1版のPDFをダウンロード' });
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  expect(download).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(pdf(1, { 'content-disposition': 'attachment; filename="../current.pdf"' })));
  expect(anchorClick.mock.instances[0].download).toBe('saved-print-v1.pdf');
});

it('a late list from A cannot replace B, even if abort is ignored', async () => {
  const a = deferred<AxiosResponse<unknown>>();
  list.mockReturnValueOnce(a.promise);
  render(<MemoryRouter><Host /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '保存版を開く' }));
  expect(screen.getByText('保存した印刷版を取得しています…')).toBeTruthy();
  list.mockResolvedValueOnce(response([row(9)]));
  act(() => setSlip(8));
  await screen.findByRole('button', { name: '第9版のPDFをダウンロード' });
  await act(async () => a.resolve(response([row(99)])));
  expect(screen.queryByText('第99版')).toBeNull();
  download.mockResolvedValue(pdf(9));
  fireEvent.click(screen.getByRole('button', { name: '第9版のPDFをダウンロード' }));
  await screen.findByText(/第9版のダウンロードを開始しました/);
  expect(download).toHaveBeenCalledExactlyOnceWith(8, 9, expect.any(AbortSignal));
});

it.each(['close', 'switch', 'unmount'] as const)('a late PDF after %s cannot create a file', async how => {
  await open();
  const pending = deferred<AxiosResponse<Blob>>();
  download.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  const signal = download.mock.calls[0][2]!;
  if (how === 'close') fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
  if (how === 'switch') act(() => setSlip(8));
  if (how === 'unmount') cleanup();
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(pdf()));
  expect(createUrl).not.toHaveBeenCalled();
  expect(screen.queryByText(/ダウンロードを開始しました/)).toBeNull();
});

it('A→B→A invalidates the old download; a stale failure cannot overwrite the fresh list or busy state', async () => {
  await open();
  const pending = deferred<AxiosResponse<Blob>>();
  download.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  // The parent switches to another slip, then back to the original id.
  act(() => setSlip(8));
  await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
  act(() => setSlip(7));
  await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
  await act(async () => pending.reject(new Error('old failure')));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(createUrl).not.toHaveBeenCalled();
  download.mockResolvedValueOnce(pdf());
  fireEvent.click(screen.getByRole('button', { name: '第1版のPDFをダウンロード' }));
  await screen.findByText(/第1版のダウンロードを開始しました/);
});

it.each([
  ['zh-CN', '已保存的打印版本', '下载第1版PDF'],
  ['en-US', 'Saved print versions', 'Download version 1 PDF'],
] as const)('renders %s controls without untranslated keys', async (locale, title, button) => {
  useLayoutStore.setState({ locale });
  render(<MemoryRouter><HistoryPrintVersionsModal slipId={7} onClose={vi.fn()} /></MemoryRouter>);
  expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
  await screen.findByRole('button', { name: button });
  expect(document.body.textContent).not.toContain('history.printVersions.');
});

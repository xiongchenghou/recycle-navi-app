import { beforeEach, expect, it, vi } from 'vitest';
import client from './client';
import { slipPrintSnapshotsApi } from './slipPrintSnapshots';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

vi.mock('./client', () => ({ default: { get: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());

it('lists saved versions through the ordinary read-only client', async () => {
  const controller = new AbortController();
  await slipPrintSnapshotsApi.list(12, controller.signal);
  expect(client.get).toHaveBeenCalledExactlyOnceWith('/slips/12/print-snapshots', { signal: controller.signal });
});

it('downloads the explicitly selected version, never latest/current/print-pdf', async () => {
  const controller = new AbortController();
  await slipPrintSnapshotsApi.download(12, 3, controller.signal);
  expect(client.get).toHaveBeenCalledExactlyOnceWith('/slips/12/print-snapshots/3/pdf', {
    responseType: 'blob', signal: controller.signal, timeout: LONG_API_TIMEOUT_MS,
  });
});

import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

/** Saved print versions only. These GETs never create a snapshot or a print job. */
export const slipPrintSnapshotsApi = {
  list(slipId: number, signal?: AbortSignal) {
    return client.get<unknown>(`/slips/${slipId}/print-snapshots`, { signal });
  },
  download(slipId: number, version: number, signal?: AbortSignal) {
    return client.get<Blob>(`/slips/${slipId}/print-snapshots/${version}/pdf`, {
      responseType: 'blob', signal, timeout: LONG_API_TIMEOUT_MS,
    });
  },
};

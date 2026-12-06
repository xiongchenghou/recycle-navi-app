import axios from 'axios';
import { historyPdfSource } from './historyPdfSource';

export interface HistoryPrintVersion {
  version: number | null;
  savedAt: string | null;
  complete: boolean;
}

/** Only an explicit opening for the currently visible detail owns this layer. */
export function historyPrintVersionOwner(detailSlipId: number | null | undefined, explicitOwnerId: number | null): number | null {
  return explicitOwnerId !== null && explicitOwnerId === detailSlipId ? explicitOwnerId : null;
}

/** Missing/ambiguous source metadata must not borrow values from today's slip. */
export function historyPrintVersions(data: unknown): HistoryPrintVersion[] {
  if (!Array.isArray(data)) throw new Error('Invalid print-version list');
  const rows = data.map((raw): HistoryPrintVersion => {
    const row = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const version = typeof row.version === 'number' && Number.isSafeInteger(row.version) && row.version > 0
      ? row.version : null;
    return {
      version,
      savedAt: typeof row.createdAt === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.createdAt)
        ? row.createdAt : null,
      complete: version !== null && row.source === 'FROZEN_SNAPSHOT'
        && (row.slipType === 'PURCHASE' || row.slipType === 'SALE'),
    };
  });
  const counts = new Map<number, number>();
  for (const row of rows) if (row.version !== null) counts.set(row.version, (counts.get(row.version) ?? 0) + 1);
  return rows.map(row => ({ ...row, complete: row.complete && counts.get(row.version!) === 1 }))
    .sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
}

/** A list row is a hint; the actual PDF response must independently prove the selected version. */
export function isSelectedFrozenPdf(headers: Record<string, unknown>, version: number, data: unknown): data is Blob {
  const source = historyPdfSource(headers);
  const mime = headers['content-type'];
  return source.kind === 'FROZEN_SNAPSHOT' && source.version === version
    && typeof mime === 'string' && mime.split(';')[0].trim().toLowerCase() === 'application/pdf'
    && data instanceof Blob && data.size > 0
    && (!data.type || data.type.toLowerCase() === 'application/pdf');
}

export function historyPrintVersionError(error: unknown): 'unavailable' | 'missing' | 'auth' | 'failed' {
  if (axios.isAxiosError(error)) {
    if (error.response?.status === 409) return 'unavailable';
    if (error.response?.status === 404) return 'missing';
    if (error.response?.status === 401 || error.response?.status === 403) return 'auth';
  }
  return 'failed';
}

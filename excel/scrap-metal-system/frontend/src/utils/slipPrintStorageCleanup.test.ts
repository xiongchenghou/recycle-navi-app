// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_PRINT_JOB_PREFIX, AUTO_PRINT_ATTEMPT_PREFIX, PRINT_STORAGE_MAX_AGE_MS, PRINT_STORAGE_MAX_ENTRIES,
  pruneSlipPrintStorage, resetSlipPrintStoragePruneForTest } from './slipPrintStorageCleanup';

const NOW = 1_800_000_000_000;
beforeEach(() => {
  const values = new Map<string, string>();
  const storage = { get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() };
  vi.stubGlobal('localStorage', storage);
  resetSlipPrintStoragePruneForTest();
});
afterEach(() => vi.unstubAllGlobals());

/* Claude 審査 #433 新規 1: 印刷の控えが消えずに origin の容量を食い潰さない */
describe('pruneSlipPrintStorage', () => {
  it('removes print keys older than the max age and legacy undated ones, keeps fresh ones and other keys', () => {
    window.localStorage.setItem(AUTO_PRINT_ATTEMPT_PREFIX + 'fresh', String(NOW - 1000));
    window.localStorage.setItem(AUTO_PRINT_ATTEMPT_PREFIX + 'old', String(NOW - PRINT_STORAGE_MAX_AGE_MS - 1));
    window.localStorage.setItem(AUTO_PRINT_ATTEMPT_PREFIX + 'legacy', '1');
    window.localStorage.setItem(AGENT_PRINT_JOB_PREFIX + 'fresh', JSON.stringify({ jobId: 1, savedAt: NOW - 1000 }));
    window.localStorage.setItem(AGENT_PRINT_JOB_PREFIX + 'legacy', JSON.stringify({ jobId: 2 }));
    window.localStorage.setItem('auth-storage', 'keep');

    expect(pruneSlipPrintStorage(NOW)).toBe(3);
    expect(Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i)).sort()).toEqual([
      AUTO_PRINT_ATTEMPT_PREFIX + 'fresh', 'auth-storage', AGENT_PRINT_JOB_PREFIX + 'fresh'].sort());
  });

  it('caps each kind at the max entries, dropping the oldest', () => {
    for (let i = 0; i < PRINT_STORAGE_MAX_ENTRIES + 5; i++)
      window.localStorage.setItem(AUTO_PRINT_ATTEMPT_PREFIX + i, String(NOW - i));
    expect(pruneSlipPrintStorage(NOW)).toBe(5);
    expect(window.localStorage.getItem(AUTO_PRINT_ATTEMPT_PREFIX + 0)).not.toBeNull();
    expect(window.localStorage.getItem(AUTO_PRINT_ATTEMPT_PREFIX + (PRINT_STORAGE_MAX_ENTRIES + 4))).toBeNull();
  });

  it('runs at most hourly unless forced', () => {
    window.localStorage.setItem(AUTO_PRINT_ATTEMPT_PREFIX + 'legacy', '1');
    pruneSlipPrintStorage(NOW);
    window.localStorage.setItem(AUTO_PRINT_ATTEMPT_PREFIX + 'legacy2', '1');
    expect(pruneSlipPrintStorage(NOW + 60_000)).toBe(0);
    expect(pruneSlipPrintStorage(NOW + 60_000, true)).toBe(1);
  });
});

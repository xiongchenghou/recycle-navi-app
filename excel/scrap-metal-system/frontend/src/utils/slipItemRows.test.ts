import { afterEach, describe, expect, it, vi } from 'vitest';
import { readDefaultItemRows, saveDefaultItemRows } from './slipItemRows';
afterEach(() => vi.unstubAllGlobals());
describe('local default row preference', () => {
  it.each([3, 5, 7] as const)('persists and reads %s rows', value => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, content: string) => values.set(key, content) });
    saveDefaultItemRows(value);
    expect(readDefaultItemRows()).toBe(value);
  });
  it.each([null, '', '0', '4', 'Infinity', 'garbage'])('invalid saved %s falls back to three', value => {
    vi.stubGlobal('localStorage', { getItem: () => value });
    expect(readDefaultItemRows()).toBe(3);
  });
  it('blocked storage does not prevent entry or changing the session preference', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(readDefaultItemRows()).toBe(3);
    expect(() => saveDefaultItemRows(5)).not.toThrow();
  });
});

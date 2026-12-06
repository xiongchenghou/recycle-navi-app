import { AxiosError, type AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';
import { historyPrintVersionError, historyPrintVersions, isSelectedFrozenPdf } from './historyPrintVersions';

const saved = { version: 1, source: 'FROZEN_SNAPSHOT', slipType: 'PURCHASE', createdAt: '2026-09-18 12:01:02' };
const headers = { 'x-pdf-source': 'FROZEN_SNAPSHOT', 'x-pdf-snapshot-version': '1', 'content-type': 'application/pdf' };
const blob = new Blob(['%PDF-test'], { type: 'application/pdf' });

it('uses stored metadata, sorted by version, without supplying missing time or current slip values', () => {
  expect(historyPrintVersions([{ ...saved, version: 2, createdAt: null }, saved])).toEqual([
    { version: 2, savedAt: null, complete: true },
    { version: 1, savedAt: '2026-09-18 12:01:02', complete: true },
  ]);
});

it('accepts an empty list but rejects an incompatible response', () => {
  expect(historyPrintVersions([])).toEqual([]);
  expect(() => historyPrintVersions({ versions: [] })).toThrow();
});

it.each([
  null, {}, { ...saved, version: 0 }, { ...saved, version: '1' },
  { ...saved, version: Number.MAX_SAFE_INTEGER + 1 },
  { ...saved, source: 'UNKNOWN' }, { ...saved, source: 'CURRENT_RECORD' },
  { ...saved, slipType: null },
])('keeps incomplete/unknown metadata disabled: %j', value => {
  expect(historyPrintVersions([value])[0].complete).toBe(false);
});

it('disables ambiguous duplicate versions and does not treat an arbitrary string as a saved time', () => {
  expect(historyPrintVersions([saved, { ...saved, createdAt: 'now' }])).toEqual([
    { version: 1, savedAt: saved.createdAt, complete: false },
    { version: 1, savedAt: null, complete: false },
  ]);
});

describe('response proof', () => {
  it('requires a nonempty PDF and the exact selected frozen version', () => {
    expect(isSelectedFrozenPdf(headers, 1, blob)).toBe(true);
    expect(isSelectedFrozenPdf({ ...headers, 'content-type': 'application/pdf; charset=binary' }, 1, blob)).toBe(true);
  });
  it.each([
    {}, { ...headers, 'x-pdf-source': 'CURRENT_RECORD' },
    { ...headers, 'x-pdf-snapshot-version': '2' }, { ...headers, 'x-pdf-snapshot-version': '01' },
    { ...headers, 'content-type': 'application/json' },
  ])('rejects unknown/current/mismatched headers: %j', invalid => {
    expect(isSelectedFrozenPdf(invalid, 1, blob)).toBe(false);
  });
  it.each([new Blob([]), new Blob(['error'], { type: 'application/json' }), '%PDF-string', null])('rejects non-PDF bodies: %j', data => {
    expect(isSelectedFrozenPdf(headers, 1, data)).toBe(false);
  });
});

it.each([[409, 'unavailable'], [404, 'missing'], [401, 'auth'], [403, 'auth'], [500, 'failed']] as const)(
  'classifies HTTP %i without showing raw customer/server data', (status, expected) => {
    const error = new AxiosError('private text', undefined, undefined, undefined, { status } as AxiosResponse);
    expect(historyPrintVersionError(error)).toBe(expected);
  },
);

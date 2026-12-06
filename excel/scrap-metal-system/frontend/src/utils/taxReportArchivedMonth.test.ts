import { describe, expect, it } from 'vitest';
import { archivedMonthState } from './taxReportArchivedMonth';

describe('archivedMonthState', () => {
  it('凍結でない月は not-archived（旧後端で archivedMonth が無くても）', () => {
    expect(archivedMonthState({ version: 1 })).toBe('not-archived');
    expect(archivedMonthState({ version: 1, archivedMonth: false })).toBe('not-archived');
    expect(archivedMonthState(null)).toBe('not-archived');
  });
  it('凍結月で版が無ければ archived-no-report', () => {
    expect(archivedMonthState({ version: 0, archivedMonth: true })).toBe('archived-no-report');
  });
  it('凍結月で版が在れば archived-with-report', () => {
    expect(archivedMonthState({ version: 2, archivedMonth: true })).toBe('archived-with-report');
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySheetInput } from './denominations';
import {
  clearDailyCashSettlementDraft,
  clearDailyCashSettlementDraftPart,
  loadDailyCashSettlementDraft,
  saveDailyCashSettlementDraft,
} from './dailyCashSettlementDraft';

const TEST_DATES = ['2026-09-08', '2026-09-09'];

beforeEach(() => {
  window.sessionStorage.clear();
  TEST_DATES.forEach(clearDailyCashSettlementDraft);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('daily cash settlement draft storage', () => {
  it('persists a draft to sessionStorage when storage is available', () => {
    expect(saveDailyCashSettlementDraft('2026-09-09', {
      savedAt: 0,
      opening: { value: '90000' },
    })).toBe(true);

    const persisted = window.sessionStorage.getItem(
      'daily-cash-settlement-draft:v1:2026-09-09',
    );
    expect(JSON.parse(persisted ?? '{}').opening?.value).toBe('90000');
  });

  it('keeps drafts isolated by business date', () => {
    saveDailyCashSettlementDraft('2026-09-08', {
      savedAt: 0,
      deposit: { sheets: { ...emptySheetInput(), yen10000: '2' }, notes: '前日', open: true },
    });
    saveDailyCashSettlementDraft('2026-09-09', {
      savedAt: 0,
      count: {
        sheets: { ...emptySheetInput(), yen10000: '7' }, notes: '当日', open: true,
        reopened: false, baseClosedAt: null,
      },
    });

    expect(loadDailyCashSettlementDraft('2026-09-08')?.deposit?.sheets.yen10000).toBe('2');
    expect(loadDailyCashSettlementDraft('2026-09-08')?.count).toBeUndefined();
    expect(loadDailyCashSettlementDraft('2026-09-09')?.count?.sheets.yen10000).toBe('7');
    expect(loadDailyCashSettlementDraft('2026-09-09')?.deposit).toBeUndefined();
  });

  it('explicit discard removes only the selected date', () => {
    saveDailyCashSettlementDraft('2026-09-08', {
      savedAt: 0, opening: { value: '80000' },
    });
    saveDailyCashSettlementDraft('2026-09-09', {
      savedAt: 0, opening: { value: '90000' },
    });

    clearDailyCashSettlementDraft('2026-09-08');

    expect(loadDailyCashSettlementDraft('2026-09-08')).toBeNull();
    expect(loadDailyCashSettlementDraft('2026-09-09')?.opening?.value).toBe('90000');
  });

  it('successful save clears only the saved part of a mixed draft', () => {
    saveDailyCashSettlementDraft('2026-09-09', {
      savedAt: 0,
      opening: { value: '90000' },
      deposit: { sheets: { ...emptySheetInput(), yen5000: '2' }, notes: '入金', open: true },
      depositEdit: { id: 11, sheets: { ...emptySheetInput(), yen1000: '25' }, notes: '訂正' },
      count: {
        sheets: { ...emptySheetInput(), yen10000: '7' }, notes: '日結', open: true,
        reopened: false, baseClosedAt: null,
      },
    });

    clearDailyCashSettlementDraftPart('2026-09-09', 'depositEdit');

    const draft = loadDailyCashSettlementDraft('2026-09-09');
    expect(draft?.depositEdit).toBeUndefined();
    expect(draft?.opening?.value).toBe('90000');
    expect(draft?.deposit?.sheets.yen5000).toBe('2');
    expect(draft?.count?.sheets.yen10000).toBe('7');
  });

  it('deposit edit restores its denomination sheets; the old amount-only shape is dropped (Q-20260926-16)', () => {
    saveDailyCashSettlementDraft('2026-09-10', {
      savedAt: 0,
      depositEdit: { id: 12, sheets: { ...emptySheetInput(), yen10000: '15' }, notes: '朝' },
    });
    expect(loadDailyCashSettlementDraft('2026-09-10')?.depositEdit?.sheets.yen10000).toBe('15');

    window.sessionStorage.setItem('daily-cash-settlement-draft:v1:2026-09-11',
      JSON.stringify({ savedAt: Date.now(), depositEdit: { id: 13, amount: '25000', notes: '旧' } }));
    expect(loadDailyCashSettlementDraft('2026-09-11')?.depositEdit).toBeUndefined();
  });

  it('restores from memory when sessionStorage is unavailable', () => {
    vi.stubGlobal('sessionStorage', {
      setItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      getItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      removeItem: () => { throw new DOMException('blocked', 'SecurityError'); },
    });

    expect(saveDailyCashSettlementDraft('2026-09-09', {
      savedAt: 0,
      count: {
        sheets: { ...emptySheetInput(), yen10000: '6' }, notes: '閉店前', open: true,
        reopened: false, baseClosedAt: null,
      },
    })).toBe(false);

    const restored = loadDailyCashSettlementDraft('2026-09-09');
    expect(restored?.count?.sheets.yen10000).toBe('6');
    expect(restored?.count?.notes).toBe('閉店前');
  });

  it('prefers the latest memory draft when a write fails over an older readable storage value', () => {
    const key = 'daily-cash-settlement-draft:v1:2026-09-09';
    const staleRaw = JSON.stringify({
      savedAt: Date.now(),
      opening: { value: '80000' },
    });
    vi.stubGlobal('sessionStorage', {
      setItem: () => { throw new DOMException('quota exceeded', 'QuotaExceededError'); },
      getItem: (requestedKey: string) => requestedKey === key ? staleRaw : null,
      removeItem: () => undefined,
    });

    expect(saveDailyCashSettlementDraft('2026-09-09', {
      savedAt: 0,
      opening: { value: '90000' },
    })).toBe(false);

    expect(loadDailyCashSettlementDraft('2026-09-09')?.opening?.value).toBe('90000');
  });

  it('does not revive a stale storage draft when removing it fails', () => {
    const key = 'daily-cash-settlement-draft:v1:2026-09-09';
    const staleRaw = JSON.stringify({
      savedAt: Date.now(),
      opening: { value: '90000' },
    });
    vi.stubGlobal('sessionStorage', {
      setItem: () => undefined,
      getItem: (requestedKey: string) => requestedKey === key ? staleRaw : null,
      removeItem: () => { throw new DOMException('blocked', 'SecurityError'); },
    });

    clearDailyCashSettlementDraft('2026-09-09');

    expect(loadDailyCashSettlementDraft('2026-09-09')).toBeNull();
  });

  it('rejects a draft timestamp from the future', () => {
    window.sessionStorage.setItem('daily-cash-settlement-draft:v1:2026-09-09', JSON.stringify({
      savedAt: Date.now() + 60_000,
      opening: { value: '90000' },
    }));

    expect(loadDailyCashSettlementDraft('2026-09-09')).toBeNull();
  });
});

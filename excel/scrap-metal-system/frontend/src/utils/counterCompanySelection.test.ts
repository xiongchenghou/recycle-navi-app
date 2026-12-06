import { describe, expect, it } from 'vitest';
import {
  COMPANY_SELECTION_REQUIRED, counterAwaitsPcCompany, isCompanySelectionRequiredError, nextCompanyBlockedDeclared,
} from './counterCompanySelection';
import { decideCounterIdleSync } from './counterIdleSync';

const live = { status: 'IN_PROGRESS', awaitingPcCompany: true, signedAt: null, collectedAt: null, slipId: null };
const httpError = (status: number, code?: string) => ({ response: { status, data: code ? { code } : {} } });

describe('PC が会社を指定すべき受付か（2026-10-10 P0・法人の死路）', () => {
  it('後端が「会社待ち」と言う進行中の受付だけ', () => {
    expect(counterAwaitsPcCompany(live)).toBe(true);
  });
  it('会社待ちでない・旧い後端（項目なし）は出さない', () => {
    expect(counterAwaitsPcCompany({ ...live, awaitingPcCompany: false })).toBe(false);
    expect(counterAwaitsPcCompany({ ...live, awaitingPcCompany: undefined })).toBe(false);
  });
  it('署名後・収下後・伝票済み・終わった受付は出さない', () => {
    expect(counterAwaitsPcCompany({ ...live, signedAt: '2026-10-10T05:00' })).toBe(false);
    expect(counterAwaitsPcCompany({ ...live, collectedAt: '2026-10-10T05:00' })).toBe(false);
    expect(counterAwaitsPcCompany({ ...live, slipId: 9 })).toBe(false);
    expect(counterAwaitsPcCompany({ ...live, status: 'CANCELLED' })).toBe(false);
    expect(counterAwaitsPcCompany(null)).toBe(false);
  });
});

describe('OCR の申告は「会社待ち」の 400 だけで再送をやめる', () => {
  it('業務 code の付いた 400 だけが会社待ち。網の失敗・5xx・別の 400 は違う', () => {
    expect(isCompanySelectionRequiredError(httpError(400, COMPANY_SELECTION_REQUIRED))).toBe(true);
    expect(isCompanySelectionRequiredError(httpError(400, 'OTHER'))).toBe(false);
    expect(isCompanySelectionRequiredError(httpError(400))).toBe(false);
    expect(isCompanySelectionRequiredError(httpError(500, COMPANY_SELECTION_REQUIRED))).toBe(false);
    expect(isCompanySelectionRequiredError(new Error('Network Error'))).toBe(false);
  });
  it('控え: 会社待ちで拒まれたら控える・成功で消す・他の失敗は前のまま', () => {
    expect(nextCompanyBlockedDeclared(null, 'p1', httpError(400, COMPANY_SELECTION_REQUIRED))).toBe('p1');
    expect(nextCompanyBlockedDeclared('p1', 'p2', null)).toBeNull();
    expect(nextCompanyBlockedDeclared('p1', 'p2', httpError(503))).toBe('p1');
    expect(nextCompanyBlockedDeclared(null, 'p2', new Error('Network Error'))).toBeNull();
  });
  it('同じ申告は再送しない・中身が変われば送る・控えが消えれば（会社が届けば）同じ申告も送る', () => {
    const base = { lastSent: null, hasSession: true, inFlight: false };
    expect(decideCounterIdleSync({ ...base, current: 'p1', companyBlocked: 'p1' })).toEqual({ kind: 'skip', why: 'awaiting-company' });
    expect(decideCounterIdleSync({ ...base, current: 'p2', companyBlocked: 'p1' })).toEqual({ kind: 'send', payload: 'p2' });
    expect(decideCounterIdleSync({ ...base, current: 'p1', companyBlocked: null })).toEqual({ kind: 'send', payload: 'p1' });
  });
});

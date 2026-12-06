import { describe, expect, it } from 'vitest';
import { driverAdoptRequest, parseDriverAdoption, parseDriverQualification, type StoredFrontContext } from './counterStoredFront';

const c: StoredFrontContext = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 7, contactId: 21, testMode: false,
  vehicle: { plateNo: '1847', plateRegion: '', plateClass: '', plateKana: '' } };
const server = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 7, contactId: 21, testMode: false, businessDate: '2026-10-08',
  eligible: true, reason: null, expiryState: 'VALID', expiresOn: '2028-05-31', driverVersion: 'dv1',
  sourceDocumentId: 4, sourceVersion: 'a'.repeat(64), sourceImageDigest: 'c'.repeat(64), historicalBasis: 'STORED_REVIEWED_FRONT',
  requiresSamePersonConfirmation: true, requiresNewSignature: true, canRescan: true };
const stamp = { schemaVersion: 1, sessionId: 'visit', customerId: 7, contactId: 21, companyName: '架空運送', driverName: '山田 太郎', driverVersion: 'dv1',
  newIntakeId: 99, newIntakeVersion: 'b'.repeat(64), sourceDocumentId: 4, sourceVersion: 'a'.repeat(64), sourceImageDigest: 'c'.repeat(64),
  adoptedByOperatorId: 1, adoptedAt: '2026-10-08T10:00:00', testMode: false, historicalBasis: 'STORED_REVIEWED_FRONT', reusedStoredDocument: true, scannedToday: false };

describe('法人の司機: 旧写しの資格を読む（Q-21 (d)）', () => {
  it('使える資格を、既存の帯が読める形で返す（司機の版を持つ）', () => {
    const q = parseDriverQualification(server, c);
    expect(q).toMatchObject({ eligible: true, contactId: 21, driverVersion: 'dv1', sourceDocumentId: 4 });
  });
  it('受付・端末・タブ・会社・司機・営業の回が違えば読まない', () => {
    for (const patch of [{ sessionId: 'x' }, { deviceId: 'x' }, { pcTabKey: 'x' }, { customerId: 8 }, { contactId: 22 }, { testMode: true }])
      expect(parseDriverQualification({ ...server, ...patch }, c)).toBeNull();
  });
  it('使えると言うのに写し・版・司機の版・同人確認の条件が欠けていれば読まない', () => {
    expect(parseDriverQualification({ ...server, sourceDocumentId: undefined }, c)).toBeNull();
    expect(parseDriverQualification({ ...server, sourceVersion: 'short' }, c)).toBeNull();
    expect(parseDriverQualification({ ...server, driverVersion: '' }, c)).toBeNull();
    expect(parseDriverQualification({ ...server, historicalBasis: 'X' }, c)).toBeNull();
  });
  it('使えない理由はそのまま通す（帯が理由に応じた出口を出す）', () => {
    expect(parseDriverQualification({ ...server, eligible: false, reason: 'DRIVER_BIRTH_UNVERIFIED', sourceDocumentId: undefined, sourceVersion: undefined }, c))
      .toMatchObject({ eligible: false, reason: 'DRIVER_BIRTH_UNVERIFIED' });
  });
  it('採用済みは印を検証して返す。印が別の司機・別の写しなら読まない', () => {
    expect(parseDriverQualification({ ...server, alreadyAdopted: true, adoption: stamp }, c)).toMatchObject({ alreadyAdopted: true });
    expect(parseDriverQualification({ ...server, alreadyAdopted: true, adoption: { ...stamp, contactId: 22 } }, c)).toBeNull();
    expect(parseDriverQualification({ ...server, alreadyAdopted: true, adoption: { ...stamp, sessionId: 'x' } }, c)).toBeNull();
  });
});

describe('法人の司機: 採用の要求と結果', () => {
  it('採用の要求は司機・司機の版・写しの版を載せ、個人用の欄を混ぜない。自動採用の印は付けたときだけ', () => {
    const q = parseDriverQualification(server, c)!;
    const manual = driverAdoptRequest(q);
    expect(manual).toEqual({ pcTabKey: 'tab', deviceId: 'ipad', customerId: 7, contactId: 21, driverVersion: 'dv1', sourceDocumentId: 4,
      sourceVersion: 'a'.repeat(64), testMode: false });
    expect(manual).not.toHaveProperty('samePerson');
    expect(manual).not.toHaveProperty('accountSelectionVersion');
    expect(driverAdoptRequest(q, true)).toMatchObject({ automatic: true });
  });
  it('使えない・採用済みの資格からは要求を作らない', () => {
    expect(driverAdoptRequest(parseDriverQualification({ ...server, eligible: false, reason: 'X', sourceDocumentId: undefined, sourceVersion: undefined }, c)!)).toBeNull();
    expect(driverAdoptRequest(parseDriverQualification({ ...server, alreadyAdopted: true, adoption: stamp }, c)!)).toBeNull();
  });
  it('採用結果は資格と同じ写し・司機・司機の版・受付のときだけ受け入れる', () => {
    const q = parseDriverQualification(server, c)!;
    expect(parseDriverAdoption(stamp, c, q)).toBeTruthy();
    for (const patch of [{ sourceDocumentId: 5 }, { contactId: 22 }, { driverVersion: 'dv2' }, { sessionId: 'x' }, { scannedToday: true }, { newIntakeId: 0 }, { driverName: '' }])
      expect(parseDriverAdoption({ ...stamp, ...patch }, c, q)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';
import {
  driverAdoptRequest, parseDriverAdoption, parseDriverQualification, parseStoredFrontAdoption, parseStoredFrontQualification,
  storedFrontAdoptRequest, type StoredFrontContext, type StoredFrontQualification,
} from './counterStoredFront';
import { storedFrontView } from './counterStoredFrontView';

/*
 * 目視照合 v3（大王 2026-10-10「宁可错了，也不能挡营业」）: 厳密には使えないが目視で代えられる旧写し（後端 visualAdoptable）は、
 * 帯に写しの写真と「OCR で読み取る」「目で確かめた・同じ方です」を並べる。読み取りが先（Enter の反射で飛ばさない）。
 * 採用の要求は visualMatch=true を名乗り、システムの自動採用とは別。
 */
const D = 'a'.repeat(64);
const ctx: StoredFrontContext = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 38, testMode: false,
  vehicle: { plateNo: '0038', plateRegion: '', plateClass: '', plateKana: '' } };
const base: StoredFrontQualification = { ...ctx, accountSelectionVersion: 'a', vehicleVersion: 'v', eligible: false,
  reason: 'MATERIAL_NOT_REVIEWED', expiryState: 'VALID', expiresOn: '2029-03-31', sourceDocumentId: 7, sourceVersion: D, visualAdoptable: true };
const view = (patch: Partial<StoredFrontQualification>) => storedFrontView({ kind: 'qualified', q: { ...base, ...patch } })!;

describe('帯の見せ方', () => {
  it('目視で代えられる理由: 写真＋［OCR で読み取る］［目で確かめた・同じ方です］の順。主たる釦は読み取り', () => {
    for (const reason of ['MATERIAL_NOT_REVIEWED', 'REVIEW_VERSION_UNKNOWN', 'REVIEW_STALE_FOR_CURRENT_MATERIAL', 'DRIVER_BIRTH_UNVERIFIED']) {
      const v = view({ reason });
      expect(v.actions, reason).toEqual(['scan', 'visualAdopt']);
      expect(v.photo, reason).toBe(true);
      expect(v.tone, reason).toBe('warn');
      expect(v.title in jaJP, reason).toBe(true);
    }
    expect(view({ reason: 'DRIVER_BIRTH_UNVERIFIED' }).title).not.toBe(view({ reason: 'MATERIAL_NOT_REVIEWED' }).title);
  });

  it('後端が目視を許さない（visualAdoptable なし）なら従来どおり。目視の釦も写真も出さない', () => {
    const v = view({ visualAdoptable: false });
    expect(v.actions).not.toContain('visualAdopt');
    expect(v.photo).toBeFalsy();
  });

  it('硬い理由（画像・テスト・人違い）は visualAdoptable が付いて来ても目視に回さない（前端も二重に守る）', () => {
    for (const reason of ['IMAGE_UNREADABLE', 'TEST_DOCUMENT_IN_LIVE', 'DRIVER_DOCUMENT_PERSON_MISMATCH', 'DRIVER_DOCUMENT_BIRTH_MISMATCH', 'OCR_NOT_DONE'])
      expect(view({ reason }).actions, reason).not.toContain('visualAdopt');
  });

  it('厳密に使える写しも写真を出す（顔を一目で確かめられる）。採用の釦は従来どおり', () => {
    const v = view({ eligible: true, reason: null, visualAdoptable: false });
    expect(v.photo).toBe(true);
    expect(v.actions).toEqual(['adopt', 'scan']);
  });

  it('文言は 3 語そろっている', () => {
    for (const key of ['storedFront.visualAdopt', 'storedFront.visual.notReviewed', 'storedFront.visual.driverBirth', 'storedFront.visual.detail',
      'storedFront.photo.zoom', 'storedFront.photo.close', 'storedFront.photo.alt', 'storedFront.photo.expired', 'storedFront.photo.until'] as const) {
      expect(jaJP[key], key).toBeTruthy(); expect(zhCN[key], key).toBeTruthy(); expect(enUS[key], key).toBeTruthy();
    }
  });
});

describe('採用の要求と応答', () => {
  it('目視の要求は visualAdoptable の写しにだけ作れ、visualMatch=true を名乗る', () => {
    expect(storedFrontAdoptRequest(base)).toBeNull();
    expect(storedFrontAdoptRequest(base, true)).toMatchObject({ visualMatch: true, sourceDocumentId: 7, samePerson: true });
    expect(storedFrontAdoptRequest({ ...base, visualAdoptable: false }, true)).toBeNull();
    // 厳密に使える写しは目視を名乗らない（従来の要求）
    const strict = storedFrontAdoptRequest({ ...base, eligible: true, reason: null, visualAdoptable: false }, true)!;
    expect(strict).not.toHaveProperty('visualMatch');
  });

  it('資格の応答の visualAdoptable を保つ。写しの番号・版が欠けた応答は目視を許さない', () => {
    const raw = { ...base, requiresSamePersonConfirmation: true, requiresNewSignature: true, canRescan: true, historicalBasis: 'UNQUALIFIED_STORED_FRONT' };
    expect(parseStoredFrontQualification(raw, ctx)?.visualAdoptable).toBe(true);
    expect(parseStoredFrontQualification({ ...raw, sourceVersion: 'x' }, ctx)?.visualAdoptable).toBe(false);
  });

  it('採用の印: 目視の来歴は visualMatch=true のときだけ通す', () => {
    const proof = { schemaVersion: 1, sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 38, testMode: false,
      newIntakeId: 9, sourceDocumentId: 7, sourceVersion: D, accountSelectionVersion: 'a', vehicleVersion: 'v', newIntakeVersion: D,
      sourceImageDigest: D, samePerson: true, reusedStoredDocument: true, scannedToday: false, adoptedByOperatorId: 1,
      adoptedAt: '2026-10-10T07:00:00', historicalBasis: 'STORED_FRONT_VISUAL_MATCH', visualMatch: true };
    expect(parseStoredFrontAdoption(proof, ctx, base)).not.toBeNull();
    expect(parseStoredFrontAdoption({ ...proof, visualMatch: undefined }, ctx, base)).toBeNull();
    expect(parseStoredFrontAdoption({ ...proof, historicalBasis: 'STORED_REVIEWED_FRONT', visualMatch: undefined }, ctx, base)).not.toBeNull();
  });

  it('司機: 目視の要求と印', () => {
    const dctx = { ...ctx, contactId: 5 };
    const raw = { ...base, contactId: 5, reason: 'DRIVER_BIRTH_UNVERIFIED', driverVersion: 'dv', requiresSamePersonConfirmation: true,
      requiresNewSignature: true, canRescan: true, historicalBasis: 'UNQUALIFIED_STORED_FRONT' };
    const q = parseDriverQualification(raw, dctx)!;
    expect(q.visualAdoptable).toBe(true);
    expect(driverAdoptRequest(q)).toBeNull();
    expect(driverAdoptRequest(q, false, true)).toMatchObject({ visualMatch: true, contactId: 5, driverVersion: 'dv' });
    expect(driverAdoptRequest(q, true, true)).toBeNull();   // 自動採用は目視を名乗れない
    const stamp = { schemaVersion: 1, sessionId: 'visit', customerId: 38, contactId: 5, testMode: false, reusedStoredDocument: true,
      scannedToday: false, historicalBasis: 'STORED_FRONT_VISUAL_MATCH', visualMatch: true, newIntakeId: 9, sourceDocumentId: 7,
      adoptedByOperatorId: 1, adoptedAt: '2026-10-10T07:00:00', driverVersion: 'dv', driverName: '合成 一郎', companyName: '合成運送',
      sourceVersion: D, newIntakeVersion: D, sourceImageDigest: D };
    expect(parseDriverAdoption(stamp, dctx, q)).not.toBeNull();
    expect(parseDriverAdoption({ ...stamp, visualMatch: false }, dctx, q)).toBeNull();
  });
});

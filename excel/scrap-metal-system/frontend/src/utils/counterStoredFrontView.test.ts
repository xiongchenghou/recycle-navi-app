import { describe, expect, it } from 'vitest';
import { jaJP } from '../i18n/locales/ja-JP';
import type { StoredFrontQualification } from './counterStoredFront';
import { STORED_FRONT_REASON_GROUP, storedFrontView } from './counterStoredFrontView';

const base: StoredFrontQualification = {
  sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 38, testMode: false,
  vehicle: { plateNo: '0038', plateRegion: '', plateClass: '', plateKana: '' },
  accountSelectionVersion: 'a', vehicleVersion: 'v', eligible: false, reason: null, expiryState: 'NONE', expiresOn: null,
};
const view = (patch: Partial<StoredFrontQualification>) => storedFrontView({ kind: 'qualified', q: { ...base, ...patch } });

describe('reason → 一言の理由・次の一手', () => {
  it('対応表の母数（後端との突き合わせは backend StoredFrontReasonFrontEndParityTest）', () => {
    expect(Object.keys(STORED_FRONT_REASON_GROUP).length).toBeGreaterThanOrEqual(25);
  });

  /** 司機の直接署名（Q-21・Q-20261009-05）の 8 理由。符号のまま「使えません」に潰すと、操作員は何をすればよいか分からない */
  const DRIVER_REASONS = ['NOT_CORPORATE_CUSTOMER', 'NOT_CORPORATE_RECEPTION', 'DRIVER_NOT_CHOSEN', 'DRIVER_NOT_OF_COMPANY',
    'DRIVER_DOCUMENT_NAME_UNKNOWN', 'DRIVER_DOCUMENT_PERSON_MISMATCH', 'DRIVER_DOCUMENT_BIRTH_MISMATCH', 'DRIVER_BIRTH_UNVERIFIED',
    'RESCAN_OR_MANUAL_STARTED'];

  it('T13: 司機の 8 理由はどれも理由ごとの一言を持ち、符号のまま出さない', () => {
    for (const reason of DRIVER_REASONS) {
      const v = view({ reason })!;
      expect(v.unknownReason, reason).toBeUndefined();
      expect(v.title, reason).not.toBe('storedFront.reason.unknown');
    }
    // 理由が違えば言い分けも違う（同じ一言へまとめるのは法人でない 2 つだけ）
    const titles = new Set(DRIVER_REASONS.map(reason => view({ reason })!.title));
    expect(titles.size).toBe(DRIVER_REASONS.length - 1);
  });

  it('T14: 法人でない・今回の読み取りが始まっている・司機未選択は読み取りへ誘わない。写しの人違い・読めないは読み取りへ', () => {
    for (const reason of ['NOT_CORPORATE_CUSTOMER', 'NOT_CORPORATE_RECEPTION', 'RESCAN_OR_MANUAL_STARTED', 'DRIVER_NOT_OF_COMPANY'])
      expect(view({ reason })!.actions, reason).not.toContain('scan');
    expect(view({ reason: 'DRIVER_NOT_CHOSEN' })!.actions).toEqual(['check']);
    for (const reason of ['DRIVER_DOCUMENT_NAME_UNKNOWN', 'DRIVER_DOCUMENT_PERSON_MISMATCH', 'DRIVER_DOCUMENT_BIRTH_MISMATCH']) {
      const v = view({ reason })!;
      expect(v.tone, reason).toBe('bad');
      expect(v.actions[0], reason).toBe('scan');
    }
    expect(view({ reason: 'DRIVER_BIRTH_UNVERIFIED' })).toMatchObject({ tone: 'warn', actions: ['scan', 'check'] });
  });

  it('不可の理由は汎用の「使えません」に潰さず、理由ごとの文言を持つ。採用釦は出さない', () => {
    for (const reason of Object.keys(STORED_FRONT_REASON_GROUP)) {
      const v = view({ reason });
      expect(v, reason).not.toBeNull();
      expect(v!.title, reason).not.toBe('storedFront.reason.unknown');
      expect(v!.title in jaJP, reason).toBe(true);
      if (v!.detail) expect(v!.detail in jaJP, reason).toBe(true);
      expect(v!.actions, reason).not.toContain('adopt');
      expect(v!.unknownReason, reason).toBeUndefined();
    }
  });

  it('今回の証明書が既にある・法人販売の受付では読み取りへ誘わない', () => {
    for (const reason of ['CURRENT_DOCUMENT_EXISTS', 'NOT_PERSONAL_RECEPTION', 'NOT_PERSONAL_CUSTOMER']) {
      expect(view({ reason })!.actions, reason).toEqual(['dismiss']);
    }
  });

  it('未確認は「壊れている」扱いにせず、確認後の再確認を出す', () => {
    for (const reason of ['MATERIAL_NOT_REVIEWED', 'REVIEW_STALE_FOR_CURRENT_MATERIAL', 'REVIEW_VERSION_UNKNOWN']) {
      const v = view({ reason })!;
      expect(v.tone, reason).toBe('warn');
      expect(v.actions, reason).toContain('check');
    }
  });

  it('未知・空の理由は使える扱いにしない（符号を残す）', () => {
    expect(view({ reason: 'SOMETHING_NEW' })).toMatchObject({ tone: 'bad', unknownReason: 'SOMETHING_NEW' });
    expect(view({ reason: 'SOMETHING_NEW' })!.actions).not.toContain('adopt');
    expect(view({ reason: null })).toMatchObject({ tone: 'bad', unknownReason: '—' });
  });

  it('旧写しが無い・採用済みは帯を出さない', () => {
    expect(view({ reason: 'NO_STORED_FRONT' })).toBeNull();
    expect(view({ eligible: true, alreadyAdopted: true })).toBeNull();
  });
});

describe('使える場合', () => {
  it('期限内は緑で、採用が主たる釦', () => {
    expect(view({ eligible: true, expiryState: 'VALID', expiresOn: '2028-05-31' }))
      .toMatchObject({ tone: 'ok', title: 'storedFront.usable', actions: ['adopt', 'scan'] });
  });
  it('期限切れ・期限不明は黄で知らせるが、資格（採用できること）は後端のまま変えない', () => {
    expect(view({ eligible: true, expiryState: 'EXPIRED', expiresOn: '2025-03-31' }))
      .toMatchObject({ tone: 'warn', title: 'storedFront.usableExpired', actions: ['adopt', 'scan'] });
    expect(view({ eligible: true, expiryState: 'UNKNOWN' }))
      .toMatchObject({ tone: 'warn', title: 'storedFront.usableExpiryUnknown', actions: ['adopt', 'scan'] });
  });
});

describe('通信・状態の失敗', () => {
  it('結果不明の採用は再送の釦を出さず、問い直しが先', () => {
    const v = storedFrontView({ kind: 'uncertain' })!;
    expect(v.actions[0]).toBe('check');
    expect(v.actions).not.toContain('adopt');
  });
  it('409 / 403 は自分の言葉で言い、普通の不可理由と混ぜない（後端の一文は持たない）', () => {
    const changed = storedFrontView({ kind: 'sourceChanged' })!;
    expect(changed).toMatchObject({ title: 'storedFront.sourceChanged', actions: ['check', 'scan'] });
    expect(changed).not.toHaveProperty('serverMessage');
    expect(storedFrontView({ kind: 'forbidden' })).toMatchObject({ title: 'storedFront.forbidden', actions: ['dismiss'] });
  });
});

/** 大王 2026-12-01（6356）: 期限切れの写しは使えないが、新しい証明書がまだでも営業は止めない。
 *  旧い証明書をそのまま iPad で読み取り・署名すれば進める（09-27 裁定: 期限切れ＋署名は古物営業法の列で確認済）。
 *  帯の案内がそれを言わないと、操作員は「更新するまで取引できない」と読んで止まる */
describe('期限切れの写し → 旧い証明書で読み直せると言う', () => {
  it('FRONT_EXPIRED の次の一手は期限切れ専用の案内', () => {
    const v = view({ reason: 'FRONT_EXPIRED', expiryState: 'EXPIRED', expiresOn: '2026-11-01' })!;
    expect(v.title).toBe('storedFront.reason.expired');
    expect(v.detail).toBe('storedFront.next.scanExpired');
    expect(v.actions).toEqual(['scan']);
    expect(String((jaJP as Record<string, string>)['storedFront.next.scanExpired'])).toContain('古い証明書');
  });
});

const SLIP_SRC = Object.values(import.meta.glob('../components/SlipForm.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string | undefined;
describe('PC の浮き層の帯は不透明の台に載る（半透明の地色で明細の見出しが透けない）', () => {
  it('旧写しの帯の台に bg-surface-card', () => {
    expect(SLIP_SRC).toBeTruthy();
    const i = SLIP_SRC!.indexOf('data-testid="stored-front-float-base"');
    expect(i).toBeGreaterThan(0);
    const tag = SLIP_SRC!.slice(SLIP_SRC!.lastIndexOf('<div', i), i);
    expect(tag).toContain('bg-surface-card');
  });
});

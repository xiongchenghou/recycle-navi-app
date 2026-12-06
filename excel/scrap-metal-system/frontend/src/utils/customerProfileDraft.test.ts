import { describe, expect, it } from 'vitest';
import {
  ageOn,
  buildProfileCommit,
  changedDraftFields,
  draftFromDetail,
  kindPatchOf,
  type CustomerProfileDraft,
} from './customerProfileDraft';

const base: CustomerProfileDraft = draftFromDetail({
  name: '山田 太郎',
  nameKana: 'ヤマダ タロウ',
  customerKind: null,
  region: '旧地名',
  plateRegion: '川口',
  plateClass: '330',
  plateKana: 'さ',
  plateNo: '1234',
  phone: '090-1111-2222',
  postalCode: '332-0012',
  address: '埼玉県川口市本町 1-2-3',
  birthDate: '1975-04-12',
  idDocumentNo: '301234567890',
  invoiceRegistration: '',
} as never);

const commit = (patch: Partial<CustomerProfileDraft>) => buildProfileCommit(base, { ...base, ...patch });

describe('draftFromDetail', () => {
  it('地名は plateRegion を先に読む（旧 region は写し）', () => {
    expect(base.region).toBe('川口');
    expect(draftFromDetail({ region: '大宮' } as never).region).toBe('大宮');
  });

  it('null は空文字になる', () => {
    expect(draftFromDetail({} as never).phone).toBe('');
    expect(base.customerKind).toBe('');
  });
});

describe('buildProfileCommit', () => {
  it('何も変えなければ空の patch', () => {
    const r = commit({});
    expect(r).toEqual({ ok: true, changed: [], patch: {}, applied: {} });
  });

  it('前後の空白だけの違いは変更に数えない', () => {
    expect(changedDraftFields(base, { ...base, phone: ' 090-1111-2222 ' })).toEqual([]);
  });

  it('氏名は trim して送り、空なら止める', () => {
    expect(commit({ name: '  山田 花子 ' })).toMatchObject({ ok: true, patch: { name: '山田 花子' } });
    expect(commit({ name: '  ' })).toEqual({ ok: false, reason: 'nameRequired' });
  });

  it('フリガナを空にしたときは送らない（後端は空で消せない）', () => {
    const r = commit({ nameKana: '' });
    expect(r).toMatchObject({ ok: true, changed: ['nameKana'], patch: {} });
  });

  it('🔴 本人情報は 1 つ変えただけでも 5 つとも送る（欠けた列は NULL になる）', () => {
    const r = commit({ phone: '080-0000-0000' });
    expect(r.ok && r.patch).toEqual({
      profileFieldsUpdate: true,
      address: '埼玉県川口市本町 1-2-3',
      birthDate: '1975-04-12',
      idDocumentNo: '301234567890',
      postalCode: '332-0012',
      phone: '080-0000-0000',
    });
  });

  it('本人情報を空にすると null（クリア）', () => {
    const r = commit({ address: '' });
    expect(r.ok && r.patch.address).toBeNull();
  });

  it('🔴 顧客区分は専用のフラグだけで送り、本人情報へ混ぜない', () => {
    const r = commit({ customerKind: 'CORPORATE' });
    expect(r.ok && r.patch).toEqual({ customerKindUpdate: true, customerKind: 'CORPORATE' });
    expect(r.ok && 'profileFieldsUpdate' in r.patch).toBe(false);
  });

  it('「推定に任せる」へ戻すと null を送る', () => {
    const chosen = { ...base, customerKind: 'INDIVIDUAL' };
    const r = buildProfileCommit(chosen, { ...chosen, customerKind: '' });
    expect(r.ok && r.patch).toEqual({ customerKindUpdate: true, customerKind: null });
    expect(kindPatchOf('')).toEqual({ customerKindUpdate: true, customerKind: null });
  });

  it('車牌は変わった枠だけ・地名は 2 列そろえて・空は消すとして載せる', () => {
    const r = commit({ region: '大宮', plateKana: '' });
    expect(r.ok && r.patch).toEqual({ region: '大宮', plateRegion: '大宮', plateKana: '' });
  });

  it('登録番号は均してから送る・形が違えば止める・同じなら送らない', () => {
    expect(commit({ invoiceRegistration: 'Ｔ９２３４５６７８９０１２３' })).toMatchObject({
      ok: true, patch: { invoiceRegistration: 'T9234567890123' },
    });
    expect(commit({ invoiceRegistration: 'T92345678901234' })).toEqual({ ok: false, reason: 'registrationInvalid' });
    const withNo = { ...base, invoiceRegistration: 'T9234567890123' };
    expect(buildProfileCommit(withNo, { ...withNo, invoiceRegistration: 't9234567890123' })).toMatchObject({ ok: true, patch: {} });
    expect(buildProfileCommit(withNo, { ...withNo, invoiceRegistration: '' })).toMatchObject({ ok: true, patch: { invoiceRegistration: '' } });
  });

  it('屋号は trim して送り、空にしたら空文字で送る（null は「触らない」なので外せなくなる）', () => {
    expect(commit({ tradeName: '  山田商店 ' })).toMatchObject({ ok: true, patch: { tradeName: '山田商店' } });
    const withName = { ...base, tradeName: '山田商店' };
    const cleared = buildProfileCommit(withName, { ...withName, tradeName: '' });
    expect(cleared.ok && cleared.patch).toEqual({ tradeName: '' });
    expect(cleared.ok && 'profileFieldsUpdate' in cleared.patch).toBe(false);
  });

  it('applied は意図フラグを除いた値（画面へ映す分）', () => {
    const r = commit({ phone: '080', customerKind: 'CORPORATE' });
    expect(r.ok && r.applied).not.toHaveProperty('profileFieldsUpdate');
    expect(r.ok && r.applied).not.toHaveProperty('customerKindUpdate');
    expect(r.ok && r.applied).toMatchObject({ phone: '080', customerKind: 'CORPORATE' });
  });
});

describe('ageOn', () => {
  const today = new Date(2026, 9, 26);
  it('誕生日の前後で 1 つ違う', () => {
    expect(ageOn('1975-10-26', today)).toBe(51);
    expect(ageOn('1975-10-27', today)).toBe(50);
  });
  it('読めなければ null', () => {
    expect(ageOn('', today)).toBeNull();
    expect(ageOn(null, today)).toBeNull();
  });
});

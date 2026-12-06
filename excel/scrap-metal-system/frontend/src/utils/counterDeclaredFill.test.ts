import { describe, it, expect } from 'vitest';
import { parseCounterDeclaredContact, planCounterDeclaredFill } from './counterDeclaredFill';

const wrap = (declared: Record<string, unknown>) => JSON.stringify({ declared });

describe('受付の申告から主档へ持って行ける連絡先', () => {
  it('個人は電話だけ —— 住所は証明書由来かもしれないので取らない（V96・裁定 C-0）', () => {
    const got = parseCounterDeclaredContact(wrap({
      name: '山田 太郎', address: '横浜市中区1-1', phone: '090-1111-2222',
    }));
    expect(got).toEqual({ phone: '090-1111-2222' });
    expect(got).not.toHaveProperty('address');
  });

  it('🔴 客が自分で直した住所でも、いまは取らない（裁定 14-2 待ち）', () => {
    expect(parseCounterDeclaredContact(wrap({
      address: '客が打ち直した住所', edited: { address: true },
    }))).toBeNull();
  });

  it('法人は会社の所在地と電話（あちらは証明書に存在しない）', () => {
    expect(parseCounterDeclaredContact(wrap({
      party: 'CORPORATE',
      company: { name: '株式会社 山田金属', address: '横浜市西区1-2-3', phone: '045-123-4567' },
      contact: { name: '田中 一郎' },
    }))).toEqual({ address: '横浜市西区1-2-3', phone: '045-123-4567' });
  });

  it('申告が無い・壊れている便では null（空の鍵を作らない）', () => {
    expect(parseCounterDeclaredContact(null)).toBeNull();
    expect(parseCounterDeclaredContact('   ')).toBeNull();
    expect(parseCounterDeclaredContact('{壊れた')).toBeNull();
    expect(parseCounterDeclaredContact(wrap({ name: '山田 太郎' }))).toBeNull();
    expect(parseCounterDeclaredContact(wrap({ phone: '   ' }))).toBeNull();
    expect(parseCounterDeclaredContact(wrap({ party: 'CORPORATE', company: {}, contact: {} }))).toBeNull();
  });
});

describe('送る分を決める', () => {
  it('画面が持っている値と同じなら送らない（往復しただけで後端を叩かない）', () => {
    expect(planCounterDeclaredFill({ address: '横浜市西区1-2-3', phone: '045-123-4567' },
      { address: '横浜市西区1-2-3', phone: '045-123-4567' })).toBeNull();
  });

  it('違う電話は送る —— 上書きするかどうかは後端が決める', () => {
    expect(planCounterDeclaredFill({ phone: '090-1111-2222' }, { phone: '045-000-0000' }))
      .toEqual({ phone: '090-1111-2222' });
  });

  it('主档の値が分からない（undefined）ときも送る', () => {
    expect(planCounterDeclaredFill({ phone: '090-1111-2222' }, {}))
      .toEqual({ phone: '090-1111-2222' });
  });

  it('片方だけ違えば、その片方だけ送る', () => {
    expect(planCounterDeclaredFill({ address: '横浜市西区1-2-3', phone: '045-123-4567' },
      { address: '旧住所', phone: '045-123-4567' })).toEqual({ address: '横浜市西区1-2-3' });
  });

  it('申告が無ければ何も送らない', () => {
    expect(planCounterDeclaredFill(null, { address: null, phone: null })).toBeNull();
  });
});

describe('職業を主档へ（V118・本人確認書 ②）', () => {
  it('個人は電話と職業を持って行く', () => {
    expect(parseCounterDeclaredContact(wrap({ phone: '090-1111-2222', occupation: '自営業' })))
      .toEqual({ phone: '090-1111-2222', occupation: '自営業' });
  });

  it('職業だけでも持って行く', () => {
    expect(parseCounterDeclaredContact(wrap({ occupation: '建設業' }))).toEqual({ occupation: '建設業' });
  });

  it('🔴 法人は職業を持って行かない（来店者に聞かない）', () => {
    const got = parseCounterDeclaredContact(wrap({ party: 'CORPORATE', occupation: '会社員',
      company: { address: '架空市1', phone: '03-0000-0000' } }));
    expect(got).not.toHaveProperty('occupation');
  });

  it('職業は送る（同じかどうかは値を持っている後端が決める・上書きの判断も後端）', () => {
    expect(planCounterDeclaredFill({ occupation: '自営業' }, { address: undefined, phone: undefined }))
      .toEqual({ occupation: '自営業' });
  });
});

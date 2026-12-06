import { describe, it, expect } from 'vitest';
import { parseCounterDeclaredCorporate, planCorporateWrite, preserveContactFields } from './counterCorporateReturn';
import slipFormSource from '../components/SlipForm.tsx?raw';

const wrap = (declared: unknown) => JSON.stringify({ identityConfirmed: true, declared });

describe('便5 法人の申告を読み取る', () => {
  it('party=CORPORATE の便だけ読む', () => {
    const got = parseCounterDeclaredCorporate(wrap({
      party: 'CORPORATE',
      company: { name: '株式会社 山田金属', address: '横浜市西区１-２-３', phone: '045-123-4567' },
      contact: { id: 7, name: '田中 一郎', furigana: 'タナカ イチロウ', birthDate: '1972-03-08' },
    }));
    expect(got).toEqual({
      company: { name: '株式会社 山田金属', address: '横浜市西区１-２-３', phone: '045-123-4567' },
      contact: { id: 7, name: '田中 一郎', furigana: 'タナカ イチロウ', birthDate: '1972-03-08' },
    });
  });

  it('🔴 個人の便は null —— company が入っているかどうかで判定しない', () => {
    expect(parseCounterDeclaredCorporate(wrap({ name: '山田 太郎', address: '横浜市' }))).toBeNull();
    // 会社名だけ紛れ込んでも、party の印が無ければ法人ではない
    expect(parseCounterDeclaredCorporate(wrap({ company: { name: '株式会社' } }))).toBeNull();
  });

  it('壊れた JSON・配列・空は null（画面を落とさない）', () => {
    expect(parseCounterDeclaredCorporate('{')).toBeNull();
    expect(parseCounterDeclaredCorporate('[]')).toBeNull();
    expect(parseCounterDeclaredCorporate(JSON.stringify({ declared: [] }))).toBeNull();
    expect(parseCounterDeclaredCorporate('')).toBeNull();
    expect(parseCounterDeclaredCorporate(null)).toBeNull();
  });

  it('担当者 id は正の整数だけ（文字列や 0 は無視して「はじめての方」扱い）', () => {
    const got = parseCounterDeclaredCorporate(wrap({
      party: 'CORPORATE', contact: { id: '7', name: '田中 一郎' },
    }));
    expect(got?.contact.id).toBeUndefined();
    expect(got?.contact.name).toBe('田中 一郎');
  });
});

describe('便5 どこへ書くかを決める', () => {
  const declared = parseCounterDeclaredCorporate(wrap({
    party: 'CORPORATE',
    company: { name: '株式会社 山田金属', address: '横浜市西区１-２-３', phone: '045-123-4567' },
    contact: { id: 7, name: '田中 一郎', furigana: 'タナカ イチロウ', birthDate: '1972-03-08' },
  }));

  it('担当者は id 付きで更新（会社の所在地はここの担当ではない）', () => {
    const plan = planCorporateWrite(declared);
    expect(plan).not.toHaveProperty('customer');   // 主档の列は counterDeclaredFill の持ち物
    expect(plan?.contact?.id).toBe(7);
    expect(plan?.contact?.body).toEqual({
      name: '田中 一郎', furigana: 'タナカ イチロウ', birthDate: '1972-03-08', primary: false,
    });
  });

  it('🔴 会社の電話は担当者の行へ書かない（需求書 17-1）', () => {
    const plan = planCorporateWrite(declared);
    expect(plan?.contact?.body).not.toHaveProperty('phone');
  });

  it('同じ会社の運転手ごとの電話だけ、その担当者へ戻す', () => {
    const d = parseCounterDeclaredCorporate(wrap({
      party: 'CORPORATE', company: { phone: '045-123-4567' },
      contact: { id: 7, name: '田中 一郎', phone: '090-1111-2222' },
    }));
    expect(planCorporateWrite(d)?.contact).toEqual({
      id: 7,
      body: { name: '田中 一郎', phone: '090-1111-2222', primary: false },
    });
  });

  it('旧電話がある担当者の申告で電話が空でも、整行更新で消さない', () => {
    const body = planCorporateWrite(declared)?.contact?.body;
    expect(body).toBeDefined();
    const merged = preserveContactFields(body!, {
      id: 7, customerId: 2, name: '田中 一郎', phone: '090-1111-2222',
      furigana: 'タナカ イチロウ', birthDate: '1972-03-08', primary: true,
      createdAt: '', updatedAt: '',
    });
    expect(merged.phone).toBe('090-1111-2222');
    expect(merged.primary).toBe(true);
  });

  it('整行更新の呼び出し側も、保存済み担当者の電話を保護する', () => {
    expect(slipFormSource).toContain('customerApi.listContacts(current.customerId!)');
    expect(slipFormSource).toContain('preserveContactFields(plan.contact.body, stored)');
  });

  it('担当者が id 無し＝新しい方。行を新規に作る形で返る', () => {
    const d = parseCounterDeclaredCorporate(wrap({
      party: 'CORPORATE', company: {}, contact: { name: '佐藤 花子' },
    }));
    const plan = planCorporateWrite(d);
    expect(plan?.contact?.id).toBeUndefined();
    expect(plan?.contact?.body.name).toBe('佐藤 花子');
  });

  it('担当者の氏名が空なら名簿へ行を生やさない（会社の所在地しか無い便は丸ごと null）', () => {
    const d = parseCounterDeclaredCorporate(wrap({
      party: 'CORPORATE', company: { address: '横浜市' }, contact: { furigana: 'タナカ' },
    }));
    expect(planCorporateWrite(d)).toBeNull();
  });

  it('個人の便では何も書かない', () => {
    expect(planCorporateWrite(null)).toBeNull();
  });
});

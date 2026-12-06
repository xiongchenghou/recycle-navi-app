import { describe, expect, it } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import pageSrc from '../pages/CounterTabletPage.tsx?raw';
import { parseCounterDisplay } from './counterTablet';

// 2026-10-02: company contact phone is separate from the scanned visitor phone.
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const count = (s: string, n: string) => code(s).split(n).length - 1;

describe('法人の名称と来店者の電話を iPad へ', () => {
  it('母数', () => {
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
    expect(pageSrc.length).toBeGreaterThan(20_000);
  });

  it('白名単: 会社の連絡先は別に許可し、住所と本人の未照合電話は捨てる', () => {
    const display = parseCounterDisplay(JSON.stringify({
      partyKind: 'CORPORATE',
      phone: '09000000000',
      company: { name: '架空商事', address: '架空県1-1', phone: '0300000000' },
      contact: { id: 7, name: '架空 担当', phone: '08000000000' },
    }));
    expect(display.company).toEqual({ name:'架空商事', phone:'0300000000' });
    expect(display.company).not.toHaveProperty('address');
    expect(display.contact?.phone).toBe('08000000000');
    expect(JSON.stringify(display)).not.toContain('09000000000');
  });

  it('PC: 受付と明細の2つのpayloadは、会社名と主档の会社電話（companyDisplay の 1 か所）と担当者電話を送る。住所は送らない', () => {
    // 2026-10-06: 会社電話を戻した（09-25「老客は主档の電話（法人は会社電話も）を iPad に出す」・09-27）。
    // 作り方は companyDisplay の 1 か所＝送り手 2 か所が揃う。住所は 09-29 から出さない（companyDisplay の結果に鍵が無い）。
    expect(count(slipFormSrc, 'company: isCorporateCounter ? companyDisplay(')).toBe(2);
    expect(count(slipFormSrc, 'company: isCorporateCounter ? {')).toBe(0);
    expect(count(slipFormSrc, 'phone: company?.phone || undefined')).toBe(0);
    expect(count(slipFormSrc, 'address: company?.address || undefined')).toBe(0);
    expect(count(slipFormSrc, 'phone: contact.phone || undefined')).toBe(1);
    expect(count(slipFormSrc, 'phone: pickedContactRef.current.phone || undefined')).toBe(1);
    expect(count(slipFormSrc, "contact: tab?.slipType !== 'SALE' && isCorporateCounter &&")).toBe(1);
    expect(count(slipFormSrc, "contact: tab.slipType !== 'SALE' && !quick && isCorporateCounter &&")).toBe(1);
  });

  it('iPad: 会社名はサマリー、本人電話は本人欄へ表示する', () => {
    expect(count(pageSrc, "companySummary={partyKind === 'CORPORATE' ? shownCompany : undefined}")).toBe(1);
    expect(count(pageSrc, "phone={partyKind === 'CORPORATE' ? contactPhone : phone}")).toBe(1);
    expect(count(pageSrc, 'const returning = state.selection?.returningPerson;')).toBe(1);
    expect(count(pageSrc, 'const matchedContactPhone = contact?.phone ?? returning?.phone;')).toBe(1);
    const personalAdoption = code(pageSrc).match(/setContactPhone\(previous => kind === 'CORPORATE'[^;]+;/g) ?? [];
    expect(personalAdoption).toHaveLength(1);
    expect(personalAdoption[0]).toContain('counterRegistrationValue(previous, contactPhoneTouched.current, matchedContactPhone, changedPerson)');
    expect(personalAdoption[0]).not.toMatch(/company(?:\?\.)?\.?(?:phone)|display\.company/);
    expect(personalAdoption[0]).toContain('contactPhoneTouched.current');
  });

  it('🔴 #445 B1: PC が選んだ担当者の電話を、証明書で照合される前に iPad へ入れない', () => {
    // 読み取り・読み直し・受付到着のどこでも display.contact.phone を種にしない
    expect(count(pageSrc, 'displayContactPhoneRef')).toBe(0);
    expect(count(pageSrc, 'displayContactPhone')).toBe(0);
    expect(code(pageSrc)).not.toMatch(/setContactPhone\([^)]*display\.contact/);
    // 照合が無ければ空（客が打っていない限り）
    expect(code(pageSrc)).toContain("kind === 'CORPORATE' && !contactPhoneTouched.current && !matchedContactPhone?.trim()");
    expect(count(pageSrc, "onChangePhone={(value) => { if (partyKind === 'CORPORATE')")).toBe(1);
  });
});

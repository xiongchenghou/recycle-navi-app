import { describe, expect, it } from 'vitest';
import { counterProgress } from './counterFlow';
import { counterEntryStep, counterReceptionMode, canHydrateCounterPerson, prepareCounterSession, quickDetailsConfirmation } from './counterReception';
import { parseCounterDisplay } from './counterTablet';
import type { ClaimedCounterSession } from '../api/counterAgent';

const quick: ClaimedCounterSession = { id: 'visit-A', receptionMode: 'CORPORATE_QUICK', step: 'SIGNATURE' };
const displayJson = JSON.stringify({ receptionMode: 'CORPORATE_QUICK', partyKind: 'CORPORATE',
  name: '別人', idDoc: { name: '別人', address: '証明書住所' }, contact: { id: 8, name: '旧担当', phone: '00000000000' },
  company: { id: 33, name: '合成会社', address: '主档住所', phone: '0000000000' }, returning: false,
  lastVisit: '昨日', idExitRoute: 'CUSTOMER_INPUT', pcCustomerId: 33,
  plateNo: '1847', plateRegion: '湘南', plateClass: '400', plateKana: 'あ', plateSync: { rev: 3, who: { plateRegion: 'OPERATOR' } },
  total: '¥11,000', detailsRev: 'revision-1', detailsTotalYen: 11000,
  items: [{ productName: '合成鉄', netWeight: '10 kg', unitPrice: '¥1,100', amount: '¥11,000', customerPhone: '秘密' }],
});

describe('trusted reception mode', () => {
  it('defaults absent/unknown mode to standard and never trusts display JSON to switch', () => {
    expect(counterReceptionMode(undefined)).toBe('STANDARD');
    expect(counterReceptionMode({ receptionMode: 'quick' })).toBe('STANDARD');
    expect(counterEntryStep({ id: 'old', displayJson })).toBe('PROFILE');
    expect(counterEntryStep({ ...quick, step: 'PROFILE' })).toBe('SIGNATURE');
  });
  it('restores quick signature/details without a personal profile route', () => {
    expect(counterEntryStep(quick)).toBe('SIGNATURE');
    expect(counterEntryStep({ ...quick, step: 'DETAILS' })).toBe('DETAILS');
    expect(counterProgress('SIGNATURE', 'scan', 'CORPORATE', true, 'CORPORATE_QUICK')).toEqual({ current: 1, total: 2 });
    expect(counterProgress('DETAILS', 'scan', 'CORPORATE', true, 'CORPORATE_QUICK')).toEqual({ current: 2, total: 2 });
    expect(counterProgress('SIGNATURE', 'confirm', 'CORPORATE', true)).toEqual({ current: 3, total: 4 });
  });
  it('refuses person hydration across visits or either quick mode', () => {
    const standard = { id: 'visit-A' };
    expect(canHydrateCounterPerson(standard, standard)).toBe(true);
    expect(canHydrateCounterPerson(standard, { id: 'visit-B' })).toBe(false);
    expect(canHydrateCounterPerson(standard, quick)).toBe(false);
    expect(canHydrateCounterPerson(quick, standard)).toBe(false);
    expect(canHydrateCounterPerson(quick, quick)).toBe(false);
  });
  it('drops personal/contact/identity fields at claim/reconnect and keeps actual visit vehicle, items and details revision', () => {
    const safe = prepareCounterSession({ ...quick, displayJson });
    expect(safe.receptionMode).toBe('CORPORATE_QUICK');
    const raw = JSON.parse(safe.displayJson!);
    for (const key of ['name', 'idDoc', 'contact', 'idExitRoute', 'returning', 'lastVisit', 'pcCustomerId']) expect(raw).not.toHaveProperty(key);
    expect(raw.company).toEqual({ name: '合成会社' });
    expect(raw).toMatchObject({ plateNo: '1847', plateRegion: '湘南', detailsRev: 'revision-1', detailsTotalYen: 11000 });
    expect(raw.items[0]).not.toHaveProperty('customerPhone');
    expect(parseCounterDisplay(safe.displayJson).plate).toMatchObject({ rev: 3, who: { plateRegion: 'OPERATOR' } });
    expect(prepareCounterSession(safe)).toEqual(safe);
  });
  it('keeps the server company-name check (state/companyId/staffFixed) through the quick whitelist and drops junk', () => {
    const keep = (check: unknown) => JSON.parse(prepareCounterSession({ ...quick,
      displayJson: JSON.stringify({ company: { name: '合成会社' }, companyCheck: check }) }).displayJson ?? '{}').companyCheck;
    expect(keep({ state: 'CONFIRMED', companyId: 33, extra: 'x' })).toEqual({ state: 'CONFIRMED', companyId: 33 });
    expect(keep({ state: 'PENDING', companyId: 33, staffFixed: true })).toEqual({ state: 'PENDING', companyId: 33, staffFixed: true });
    expect(keep({ state: 'DISPUTED' })).toEqual({ state: 'DISPUTED' });
    expect(keep({ state: 'OTHER', companyId: 33 })).toBeUndefined();
    expect(keep('CONFIRMED')).toBeUndefined();
  });

  it('keeps ordinary parsing unchanged and quick confirm never claims identity', () => {
    expect(parseCounterDisplay(displayJson).name).toBe('別人');
    expect(parseCounterDisplay(displayJson, 'CORPORATE_QUICK').name).toBeUndefined();
    expect(JSON.parse(quickDetailsConfirmation(displayJson))).toEqual({ detailsConfirmed: true, details: { rev: 'revision-1', total: 11000 } });
    expect(JSON.parse(quickDetailsConfirmation('{broken'))).toEqual({ detailsConfirmed: true, details: {} });
    expect(prepareCounterSession({ id: 'old', displayJson }).displayJson).toBe(displayJson);
  });
});

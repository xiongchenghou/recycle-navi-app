import { describe, expect, it } from 'vitest';
import type { CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';
import { counterCollectedPhoneReplay } from './counterCollectedPhoneReplay';

const tab = { id: 'tab-A', customerId: 31, customerName: '合成 太郎', plateNo: '1234' } as SlipTabState;
const session: CounterSession = { id: 'session-A', pcTabKey: tab.id, plateNo: tab.plateNo, customerId: 31,
  status: 'COMPLETED', collectedAt: 'collected',
  identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 31 }),
  submittedJson: JSON.stringify({ declared: { name: '合成 太郎', phone: '000-0000-0031',
    address: '当日の確認住所', occupation: '古い職業', plateRegion: '古い地名' } }) };
const replay = (s: CounterSession | null = session, t: SlipTabState = tab, active = session.id, newly: number | null = null) =>
  counterCollectedPhoneReplay(s, t, active, newly);
describe('collected personal phone retry preserves ownership and unrelated later edits', () => {
  it('a restored bound person replays only the phone through the existing fill-only endpoint', () => {
    expect(replay()).toEqual({ key: JSON.stringify(['session-A', 31, '000-0000-0031']),
      submittedJson: JSON.stringify({ declared: { phone: '000-0000-0031' } }) });
  });
  it('a just-created first customer gets the collected phone without plate matching as identity', () => {
    expect(replay({ ...session, customerId: undefined, identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }) }, tab, session.id, 31)).not.toBeNull();
  });
  it('a first-visit NOT_FOUND already attached to the same customer can retry after reload', () => {
    expect(replay({ ...session, identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }) })).not.toBeNull();
  });
  it.each([
    ['sale tab', session, { ...tab, slipType: 'SALE' }, session.id, null],
    ['expired declaration', { ...session, status: 'EXPIRED' }, tab, session.id, null],
    ['another saved slip', { ...session, slipId: 88 }, tab, session.id, null],
    ['different session', session, tab, 'session-B', null],
    ['different tab', { ...session, pcTabKey: 'tab-B' }, tab, session.id, null],
    ['different vehicle visit', { ...session, plateNo: '5678' }, tab, session.id, null],
    ['uncollected declaration', { ...session, collectedAt: undefined }, tab, session.id, null],
    ['cancelled declaration', { ...session, status: 'CANCELLED' }, tab, session.id, null],
    ['ambiguous document', { ...session, identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [31, 32] }) }, tab, session.id, null],
    ['another confirmed customer with same plate', session, { ...tab, customerId: 32 }, session.id, null],
    ['unbound existing customer', { ...session, customerId: undefined, identityResolution: undefined }, tab, session.id, null],
    ['new customer different full name', { ...session, customerId: undefined, identityResolution: undefined }, { ...tab, customerName: '別の 太郎' }, session.id, 31],
    ['corporate declaration', { ...session, submittedJson: JSON.stringify({ declared: { party: 'CORPORATE', company: { phone: '000-0000-9999' }, contact: { phone: '000-0000-0031' } } }) }, tab, session.id, null],
    ['no phone', { ...session, submittedJson: JSON.stringify({ declared: { name: '合成 太郎' } }) }, tab, session.id, null],
    ['malformed declaration', { ...session, submittedJson: '{' }, tab, session.id, null],
  ] as const)('does not replay %s', (_label, s, t, active, newly) => {
    expect(replay(s as CounterSession, t as SlipTabState, active, newly)).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CounterStoredFrontStrip from './CounterStoredFrontStrip';

const api = vi.hoisted(() => ({ get: vi.fn(), adopt: vi.fn(), getDriver: vi.fn(), adoptDriver: vi.fn(), recover: vi.fn() }));
vi.mock('../../api/counter', () => ({ getCounterStoredFront: api.get, adoptCounterStoredFront: api.adopt,
  getCounterStoredFrontDriver: api.getDriver, adoptCounterStoredFrontDriver: api.adoptDriver }));
vi.mock('../../utils/counterRecovery', () => ({ openCounterRecovery: api.recover }));

const c = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 7, contactId: 21, testMode: false,
  vehicle: { plateNo: '1847', plateRegion: '', plateClass: '', plateKana: '' } };
const qualification = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 7, contactId: 21, testMode: false,
  eligible: true, reason: null, expiryState: 'VALID', expiresOn: '2028-05-31', driverVersion: 'dv1', sourceDocumentId: 4,
  sourceVersion: 'a'.repeat(64), sourceImageDigest: 'c'.repeat(64), historicalBasis: 'STORED_REVIEWED_FRONT',
  requiresSamePersonConfirmation: true, requiresNewSignature: true, canRescan: true };
const stamp = { schemaVersion: 1, sessionId: 'visit', customerId: 7, contactId: 21, companyName: '架空運送', driverName: '山田 太郎', driverVersion: 'dv1',
  newIntakeId: 99, newIntakeVersion: 'b'.repeat(64), sourceDocumentId: 4, sourceVersion: 'a'.repeat(64), sourceImageDigest: 'c'.repeat(64),
  adoptedByOperatorId: 1, adoptedAt: '2026-10-08T10:00:00', testMode: false, historicalBasis: 'STORED_REVIEWED_FRONT', reusedStoredDocument: true, scannedToday: false };

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  for (const f of Object.values(api)) f.mockReset();
  api.getDriver.mockResolvedValue(qualification); api.adoptDriver.mockResolvedValue(stamp);
});
afterEach(cleanup);

describe('PC の旧写し帯: 法人の司機の経路（Q-21 (d)）', () => {
  it('contactId があれば司機用 API だけを使い、厳密に使えるときは自動採用する（automatic の印つき・個人用 API は呼ばない）', async () => {
    const adopted = vi.fn();
    render(<CounterStoredFrontStrip context={c} accountName="架空運送" isCurrent={() => true} onClose={vi.fn()} onAdopted={adopted} />);
    await waitFor(() => expect(adopted).toHaveBeenCalledTimes(1));
    expect(api.getDriver).toHaveBeenCalledExactlyOnceWith('visit', 'tab');
    expect(api.adoptDriver).toHaveBeenCalledExactlyOnceWith('visit', {
      pcTabKey: 'tab', deviceId: 'ipad', customerId: 7, contactId: 21, driverVersion: 'dv1', sourceDocumentId: 4,
      sourceVersion: 'a'.repeat(64), testMode: false, automatic: true });
    expect(api.get).not.toHaveBeenCalled(); expect(api.adopt).not.toHaveBeenCalled();
  });
  it('🔴 司機の自動採用でも、採用済みになるまで帯を描かない（大王 2026-11-25・最高指示 111）', async () => {
    let release!: (v: unknown) => void;
    api.adoptDriver.mockReturnValue(new Promise(r => { release = r; }));
    const adopted = vi.fn(); let seen = false;
    const observer = new MutationObserver(() => { if (document.querySelector('[data-testid="stored-front-strip"]')) seen = true; });
    observer.observe(document.body, { childList: true, subtree: true });
    const view = render(<CounterStoredFrontStrip context={c} accountName="架空運送" isCurrent={() => true} onClose={vi.fn()} onAdopted={adopted} />);
    expect(screen.queryByTestId('stored-front-strip')).toBeNull();
    await waitFor(() => expect(api.adoptDriver).toHaveBeenCalledTimes(1));
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByTestId('stored-front-strip')).toBeNull();
    adopted.mockImplementation(() => view.unmount());
    release(stamp);
    await waitFor(() => expect(adopted).toHaveBeenCalledTimes(1));
    expect(seen).toBe(false); observer.disconnect();
  });
  it('司機の写しが使えない（生年月日を確かめられない等）なら自動採用せず、理由に応じた帯を出す', async () => {
    api.getDriver.mockResolvedValue({ ...qualification, eligible: false, reason: 'DRIVER_BIRTH_UNVERIFIED', sourceDocumentId: undefined, sourceVersion: undefined });
    const adopted = vi.fn();
    render(<CounterStoredFrontStrip context={c} accountName="架空運送" isCurrent={() => true} onClose={vi.fn()} onAdopted={adopted} />);
    await screen.findByTestId('stored-front-strip');
    expect(api.adoptDriver).not.toHaveBeenCalled(); expect(adopted).not.toHaveBeenCalled();
  });
  it('サーバーの採用結果が別の司機・別の写しなら受け入れず「結果不明」にして盲目的に再送しない', async () => {
    api.adoptDriver.mockResolvedValue({ ...stamp, contactId: 22 });
    const adopted = vi.fn();
    render(<CounterStoredFrontStrip context={c} accountName="架空運送" isCurrent={() => true} onClose={vi.fn()} onAdopted={adopted} />);
    await waitFor(() => expect(api.adoptDriver).toHaveBeenCalledTimes(1));
    await new Promise(r => setTimeout(r, 50));
    expect(adopted).not.toHaveBeenCalled(); expect(api.adoptDriver).toHaveBeenCalledTimes(1);
  });
  it('contactId が無い（個人）の呼び出しは従来どおり個人用 API', async () => {
    const { contactId: _omit, ...personal } = c; void _omit;
    api.get.mockResolvedValue({ ...qualification, contactId: undefined, accountSelectionVersion: 'a1', vehicleVersion: 'v1', vehicle: c.vehicle, driverVersion: undefined });
    render(<CounterStoredFrontStrip context={personal} accountName="客" isCurrent={() => true} onClose={vi.fn()} onAdopted={vi.fn()} autoAdopt={false} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(api.getDriver).not.toHaveBeenCalled();
  });
});

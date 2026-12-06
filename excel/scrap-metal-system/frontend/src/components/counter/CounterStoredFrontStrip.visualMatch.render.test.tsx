// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CounterStoredFrontStrip from './CounterStoredFrontStrip';

/*
 * 目視照合 v3（大王 2026-10-10「宁可错了，也不能挡营业」）: 厳密には使えない旧写し（司機の生年月日なし・読取内容が未確認）でも、
 * 帯に写しの写真を出し、操作員が顔を見て［写真を見て・同じ方です］を押せば採用する（visualMatch の印つき・自動では採用しない）。
 */
const api = vi.hoisted(() => ({ get: vi.fn(), adopt: vi.fn(), getDriver: vi.fn(), adoptDriver: vi.fn(), recover: vi.fn(), image: vi.fn() }));
vi.mock('../../api/counter', () => ({ getCounterStoredFront: api.get, adoptCounterStoredFront: api.adopt,
  getCounterStoredFrontDriver: api.getDriver, adoptCounterStoredFrontDriver: api.adoptDriver }));
vi.mock('../../utils/counterRecovery', () => ({ openCounterRecovery: api.recover }));
vi.mock('../../api/idDocuments', () => ({ idDocumentApi: { getSideImage: api.image } }));

const D = 'a'.repeat(64);
const c = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 7, contactId: 21, testMode: false,
  vehicle: { plateNo: '1847', plateRegion: '', plateClass: '', plateKana: '' } };
const unverified = { sessionId: 'visit', deviceId: 'ipad', pcTabKey: 'tab', customerId: 7, contactId: 21, testMode: false,
  eligible: false, reason: 'DRIVER_BIRTH_UNVERIFIED', visualAdoptable: true, expiryState: 'EXPIRED', expiresOn: '2026-08-31',
  driverVersion: 'dv1', sourceDocumentId: 4, sourceVersion: D, sourceImageDigest: D, historicalBasis: 'UNQUALIFIED_STORED_FRONT',
  requiresSamePersonConfirmation: true, requiresNewSignature: true, canRescan: true };
const stamp = { schemaVersion: 1, sessionId: 'visit', customerId: 7, contactId: 21, companyName: '架空運送', driverName: '山田 太郎', driverVersion: 'dv1',
  newIntakeId: 99, newIntakeVersion: D, sourceDocumentId: 4, sourceVersion: D, sourceImageDigest: D, adoptedByOperatorId: 1,
  adoptedAt: '2026-10-10T07:00:00', testMode: false, historicalBasis: 'STORED_FRONT_VISUAL_MATCH', visualMatch: true,
  unmetReason: 'DRIVER_BIRTH_UNVERIFIED', reusedStoredDocument: true, scannedToday: false };
// 1×1 の PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  for (const f of Object.values(api)) f.mockReset();
  api.getDriver.mockResolvedValue(unverified); api.adoptDriver.mockResolvedValue(stamp);
  api.image.mockResolvedValue({ data: { mime: 'image/png', imageBase64: PNG } });
});
afterEach(cleanup);

const strip = (onAdopted = vi.fn()) =>
  render(<CounterStoredFrontStrip context={c} accountName="架空運送" isCurrent={() => true} onClose={vi.fn()} onAdopted={onAdopted} />);

describe('PC の旧写し帯: 目視照合', () => {
  it('写真と［OCR で読み取り直す］→［写真を見て・同じ方です］の順。自動では採用しない', async () => {
    strip();
    const img = await screen.findByRole('img', { name: '前回の証明書の写真' });
    expect(img.getAttribute('src')).toBe(`data:image/png;base64,${PNG}`);
    // 司機の写しを名指しで読む（毎回の閲覧監査は後端）
    expect(api.image).toHaveBeenCalledWith(7, 'FRONT', 21, expect.anything());
    const actions = [...screen.getByTestId('stored-front-strip').querySelectorAll('[data-stored-front-action]')]
      .map(b => b.getAttribute('data-stored-front-action'));
    expect(actions).toEqual(['scan', 'visualAdopt']);
    // 期限は写真に重ねず文字で（写真の上には拡大の虫眼鏡だけ）
    expect(screen.getByTestId('stored-front-card-sub').textContent).toContain('期限切れ 2026/08');
    expect(img.parentElement?.textContent).toBe('🔍');
    // 帯の高さは 62px を保つ（min-h）
    expect(screen.getByTestId('stored-front-strip').className).toContain('min-h-[62px]');
    expect(api.adoptDriver).not.toHaveBeenCalled();
  });

  it('［写真を見て・同じ方です］で visualMatch の印つきで採用し、自動の印は付けない', async () => {
    const adopted = vi.fn();
    strip(adopted);
    fireEvent.click(await screen.findByRole('button', { name: '写真を見て・同じ方です' }));
    await waitFor(() => expect(adopted).toHaveBeenCalledTimes(1));
    expect(api.adoptDriver).toHaveBeenCalledExactlyOnceWith('visit', {
      pcTabKey: 'tab', deviceId: 'ipad', customerId: 7, contactId: 21, driverVersion: 'dv1', sourceDocumentId: 4,
      sourceVersion: D, testMode: false, visualMatch: true });
  });

  it('写真を押すと拡大し、Esc で閉じる。拡大の中からも同じ二つの出口を押せる', async () => {
    strip();
    fireEvent.click(await screen.findByRole('button', { name: '証明書の写真を拡大' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('img')).toBeTruthy();
    // 帯では説明文を畳む（一屏・1 段に保つ）。拡大の中では読める
    expect(dialog.textContent).toContain('写真の顔を見て同じ方なら');
    expect([...screen.getByTestId('stored-front-strip').querySelectorAll('.sr-only')].map(e => e.textContent).join('')).toContain('写真の顔を見て同じ方なら');
    expect([...dialog.querySelectorAll('[data-stored-front-action]')].map(b => b.getAttribute('data-stored-front-action')))
      .toEqual(['scan', 'visualAdopt']);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('人違いの写し（目視に回さない理由）は写真を読まない（閲覧監査を無駄に増やさない）', async () => {
    api.getDriver.mockResolvedValue({ ...unverified, reason: 'DRIVER_DOCUMENT_PERSON_MISMATCH', visualAdoptable: false });
    strip();
    await screen.findByTestId('stored-front-strip');
    await new Promise(r => setTimeout(r, 30));
    expect(api.image).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '写真を見て・同じ方です' })).toBeNull();
  });

  it('写真が読めなくても帯は出し、二つの出口は残す（止めない）', async () => {
    api.image.mockRejectedValue(new Error('network'));
    strip();
    expect(await screen.findByRole('button', { name: '写真を見て・同じ方です' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: '前回の証明書の写真' })).toBeNull();
  });
});

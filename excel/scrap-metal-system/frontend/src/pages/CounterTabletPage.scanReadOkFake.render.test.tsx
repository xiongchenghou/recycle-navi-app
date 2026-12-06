// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(), capture: vi.fn(),
  testScan: vi.fn(), upload: vi.fn(), fakeRead: vi.fn() }));
// 光の最低 1 往復（3400ms）は別の試験（scanMinSweep）が守る。ここの主題ではないので 0 にする
vi.mock('../utils/counterScanFace', async original => ({ ...await original<object>(), SCAN_MIN_SWEEP_MS: 0 }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared, postCounterTestScan: api.testScan, uploadCounterIdDocument: api.upload }));
// 見本の証件で流れを通す形（ID_DOCUMENT_IS_FAKE）。読みは即座に見本を返す
vi.mock('../utils/counterFakeIdDocument', async importOriginal => ({ ...await importOriginal<object>(),
  ID_DOCUMENT_IS_FAKE: true, readIdDocument: api.fakeRead }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'READY', streamVerdict: null, capture: api.capture, open: vi.fn() }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: ({ onRead, readOk }: { onRead: () => void; readOk?: boolean }) =>
    <div data-testid="scan-face" data-read-ok={String(Boolean(readOk))}>
      <button data-testid="read" onClick={onRead}>read</button></div>,
  WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div>details</div>, SignatureFace: () => <div>signature</div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';
import { SCAN_READ_OK_HOLD_MS } from '../utils/counterScanFace';

/**
 * 見本の証件の経路（FAKE）でも、読めたら ✓ を約 1.2 秒見せてから確認頁へ（大王 2026-10-17 草稿 v2・A 審 #889 P3）。
 *
 * <p>⚠️ この経路で「証件を ✓ の前に頁へ渡す」こと自体は、いまは目に見える違いを生まない —— 登録の効果は
 * {@code expectedIntakeId === -1}（上げていない）なら何もしないので、本物の経路のように確認頁へ飛ばない（変異で確かめた）。
 * ここで守るのは「FAKE でも ✓ を飛ばさない・間を置いてから入る」こと。登録の効果の門が変われば、先に渡す形はここで赤くなる。</p>
 */

const visit = { id: 'visit-1', step: 'PROFILE', receptionMode: 'STANDARD', testMode: true,
  displayJson: JSON.stringify({ plateNo: '1847', partyKind: undefined }) };
beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'INDIVIDUAL' } });
  api.current.mockImplementation(() => new Promise<never>(() => {}));
  api.poll.mockResolvedValue({ session: visit });
  api.fakeRead.mockResolvedValue({ name: '見本 太郎', address: '架空県見本市1-1' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('見本の証明書の経路（FAKE）でも ✓ の後に確認頁', () => {
  it('🔴 読めた瞬間は読み取りの頁のまま ✓ を見せ、間を置いてから確認頁へ移る', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('read'));
    await waitFor(() => expect(screen.getByTestId('scan-face').dataset.readOk).toBe('true'), { timeout: 3000 });
    const shownAt = Date.now();
    // 先に証件を渡していると、ここで（数ミリ秒後に）確認頁へ移ってしまう
    await new Promise(r => setTimeout(r, 300));
    expect(screen.queryByTestId('profile-face')).toBeNull();
    await screen.findByTestId('profile-face', {}, { timeout: SCAN_READ_OK_HOLD_MS + 2000 });
    expect(Date.now() - shownAt).toBeGreaterThanOrEqual(SCAN_READ_OK_HOLD_MS - 200);
    expect(api.fakeRead).toHaveBeenCalledTimes(1);
    expect(api.upload).not.toHaveBeenCalled();
  });
});

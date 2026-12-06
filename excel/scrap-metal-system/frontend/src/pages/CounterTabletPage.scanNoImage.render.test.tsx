// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(),
  capture: vi.fn(), recover: vi.fn(), upload: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'LIVE',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared, uploadCounterIdDocument: api.upload }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'READY', streamVerdict: 'OK', capture: api.capture, open: vi.fn(), recover: api.recover }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: ({ phase, onRead, onTestScanFail }: { phase: string; onRead: () => void; onTestScanFail?: { onClick: () => void } }) =>
    <div data-testid="scan-face" data-phase={phase}><button data-testid="read" onClick={onRead}>read</button>
      {onTestScanFail && <button data-testid="test-fail" onClick={onTestScanFail.onClick}>fail</button>}</div>,
  WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div>details</div>, SignatureFace: () => <div>signature</div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';
import { onScreenTrace } from '../utils/counterScreenTrace';
import { SCAN_MIN_SWEEP_MS } from '../utils/counterScanFace';

/**
 * 🔴 扫描枠の白屏（本番録画 2026-11-04〜06）: 映像が来ていないのに客へ「置き直し」と言っていた。
 * 客が何度置いても直らず、頁を開き直すまで動かない。
 */
const visit = (testMode = false) => ({ id: 'visit-1', step: 'PROFILE', receptionMode: 'STANDARD', testMode,
  displayJson: JSON.stringify({ plateNo: '1847', partyKind: undefined }) });
const phase = () => screen.getByTestId('scan-face').dataset.phase;
const hang = () => new Promise<never>(() => {});
const tags: string[] = [];
let off = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'INDIVIDUAL' } });
  api.current.mockImplementation(hang);
  api.poll.mockResolvedValue({ session: visit() });
  tags.length = 0;
  off = onScreenTrace((tag) => { tags.push(tag); });
});
afterEach(() => { off(); cleanup(); vi.restoreAllMocks(); });

async function pressRead() {
  render(<CounterTabletPage />);
  await waitReceptionSettled(api.current, 'visit-1');
  fireEvent.click(await screen.findByTestId('read'));
}

describe('🔴 撮れなかった便（映像が来ていない）', () => {
  it('置き直しへ入らず、光も走らせず、すぐ読み取り前へ戻してカメラを開き直す', async () => {
    api.capture.mockReturnValue(null);
    api.recover.mockReturnValue(true);
    const pressedAt = Date.now();
    await pressRead();
    await waitFor(() => expect(api.recover).toHaveBeenCalledTimes(1));
    expect(Date.now() - pressedAt).toBeLessThan(SCAN_MIN_SWEEP_MS);
    await waitFor(() => expect(phase()).toBe('IDLE'));
    expect(api.upload).not.toHaveBeenCalled();
    expect(tags).toEqual(['id-read:no-frame:no-image']);
  });
});

describe('🔴 もう開き直せない便（流が無い・数えが尽きた）', () => {
  it('今までどおり段 5-a へ倒す。「証明書がない」の出口はこの段でしか出ない（拦住必须给出口）', { timeout: 15000 }, async () => {
    api.capture.mockReturnValue(null);
    api.recover.mockReturnValue(false);
    await pressRead();
    await waitFor(() => expect(phase()).toBe('RETRY'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    expect(api.recover).toHaveBeenCalledTimes(1);
    expect(api.upload).not.toHaveBeenCalled();
    expect(tags).toEqual(['id-read:no-frame:no-image']);
  });
});

describe('切り抜けなかった便（映像は在る）', () => {
  it('今までどおり光を走らせてから置き直し。カメラには触らない', { timeout: 15000 }, async () => {
    api.capture.mockReturnValue({ imageBase64: 'x', mime: 'image/jpeg', cropped: false });
    await pressRead();
    await waitFor(() => expect(phase()).toBe('READING'));
    await waitFor(() => expect(phase()).toBe('RETRY'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    expect(api.recover).not.toHaveBeenCalled();
    expect(tags).toEqual(['id-read:no-frame:not-cropped']);
  });
});

describe('テスト用の「読めなかった」釦', () => {
  it('置き直しの頁を見るための釦なので、撮れなかった扱いでもカメラには触らない', { timeout: 15000 }, async () => {
    api.poll.mockResolvedValue({ session: visit(true) });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-fail'));
    await waitFor(() => expect(phase()).toBe('RETRY'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    expect(api.recover).not.toHaveBeenCalled();
  });
});

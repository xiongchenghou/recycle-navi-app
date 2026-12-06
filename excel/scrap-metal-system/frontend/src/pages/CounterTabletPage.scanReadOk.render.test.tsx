// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(), capture: vi.fn(),
  testScan: vi.fn(), upload: vi.fn() }));
// 光の最低 1 往復（3400ms）は別の試験（scanMinSweep）が守る。ここの主題ではないので 0 にする
vi.mock('../utils/counterScanFace', async original => ({ ...await original<object>(), SCAN_MIN_SWEEP_MS: 0 }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared, postCounterTestScan: api.testScan, uploadCounterIdDocument: api.upload }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: ({ onTestScan, readOk }: { onTestScan?: { onClick: () => void }; readOk?: boolean }) =>
    <div data-testid="scan-face" data-read-ok={String(Boolean(readOk))}>
      {onTestScan && <button data-testid="test-scan" onClick={onTestScan.onClick}>test-scan</button>}</div>,
  WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div>details</div>, SignatureFace: () => <div>signature</div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';
import { SCAN_READ_OK_HOLD_MS } from '../utils/counterScanFace';
import { translate } from '../i18n';
/** 頁の `CANCELLED_FACE_MS`（裁定 4-3・取消を名乗る 3 秒）と同じ値。頁は部品の module なので定数を書き出していない */
const CANCELLED_FACE_MS = 3_000;

/**
 * 読めたら ✓ を約 1.2 秒見せてから確認頁へ（大王 2026-10-17 草稿 v2）。
 * 🔴 間に受付が替わったら、遅れて「確認頁へ」を押さない（次の客の頁を動かさない）。
 */

const visit = (id: string) => ({ id, step: 'PROFILE', receptionMode: 'STANDARD', testMode: true,
  displayJson: JSON.stringify({ plateNo: '1847', partyKind: undefined }) });
const hang = () => new Promise<never>(() => {});
/** 受付の見張り（fetchCurrentCounterSession(id, version) —— 引数 2 つ）を外から終わらせる口 */
let endVisit1: (v: unknown) => void = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'INDIVIDUAL' } });
  api.testScan.mockResolvedValue({ intakeId: 77, status: 'DONE' });
  let delivered = false;
  api.current.mockImplementation((...args: unknown[]) => {
    // 見張り（引数 2 つ）。visit-1 の見張りだけ外から終わらせられるようにする
    if (args.length >= 2) return args[0] === 'visit-1' ? new Promise(resolve => { endVisit1 = resolve; }) : hang();
    // 読み取りの結果待ち（引数 1 つ）。模擬スキャンの後の最初の 1 回だけ読めた結果を返す
    if (api.testScan.mock.calls.length > 0 && !delivered) {
      delivered = true;
      return Promise.resolve({ session: visit('visit-1'), version: 'v1',
        idDocument: { status: 'DONE', intakeId: 77, name: '田中 太郎', address: '架空県テスト市一番町1-2-3' } });
    }
    return hang();
  });
  // 1 人目の後に受付が終われば、次の巡回で 2 人目が来る
  api.poll.mockResolvedValueOnce({ session: visit('visit-1') }).mockResolvedValue({ session: visit('visit-2') });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const readOk = () => screen.getByTestId('scan-face').dataset.readOk;

describe('読めた後の ✓（約 1.2 秒）', () => {
  it('読めた瞬間は読み取りの頁のまま ✓ を見せ、間を置いてから確認頁へ移る', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(readOk()).toBe('true'), { timeout: 5000 });
    const shownAt = Date.now();
    expect(screen.queryByTestId('profile-face')).toBeNull();
    await screen.findByTestId('profile-face', {}, { timeout: SCAN_READ_OK_HOLD_MS + 2000 });
    expect(Date.now() - shownAt).toBeGreaterThanOrEqual(SCAN_READ_OK_HOLD_MS - 200);
    expect(screen.queryByTestId('scan-face')).toBeNull();
  });

  it('🔴 ✓ の間に受付が替わったら、次の客の頁は読み取りのまま（確認頁へ動かさない・✓ も持ち越さない）', { timeout: 25000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(readOk()).toBe('true'), { timeout: 5000 });
    // ✓ の間に PC が受付を取り消し、すぐ次の客が来た
    await act(async () => { endVisit1({ ended: 'CANCELLED', session: null, idDocument: { status: 'NONE' }, version: 'cancelled' }); });
    await waitFor(() => expect(api.current).toHaveBeenCalledWith('visit-2', null), { timeout: 3000 });
    // 取消は 3 秒名乗ってから次の客の頁へ（裁定 4-3・CANCELLED_FACE_MS）。以前はここを 3 秒の waitFor で待ち、
    // 本地でも 2,995ms を使い切って CI の遅い便だけ赤くなっていた（A 意見 #1301 ③: 直近の赤 15 便のうち 9 便）。
    // 名乗りの面を先に確かめ、その 3 秒＋余裕を明示して待つ
    expect(screen.getByText(translate('ja-JP', 'counter.cancelled.title'))).toBeTruthy();
    await waitFor(() => expect(readOk()).toBe('false'), { timeout: CANCELLED_FACE_MS + 5000 });
    await act(async () => { await new Promise(r => setTimeout(r, SCAN_READ_OK_HOLD_MS + 300)); });
    expect(screen.queryByTestId('profile-face')).toBeNull();
    expect(screen.getByTestId('scan-face')).toBeTruthy();
  });
});

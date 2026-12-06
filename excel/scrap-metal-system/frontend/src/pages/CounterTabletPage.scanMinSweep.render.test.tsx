// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(), capture: vi.fn(),
  testScan: vi.fn(), upload: vi.fn() }));
/** true の便だけ、読み取りは上げた直後に時間切れ（PENDING）で返す —— 本物の期限（数十秒）を待たずに係員待ちへ降ろす */
const readFlags = vi.hoisted(() => ({ pending: false }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared, postCounterTestScan: api.testScan, uploadCounterIdDocument: api.upload }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() }) }));
// 見張りの張り直し（版なし）の間を短くする —— 既定の数秒を待つと 3400ms の内に収まらない。判断の形はそのまま
vi.mock('../utils/counterSessionPoll', async importOriginal => {
  const real = await importOriginal<typeof import('../utils/counterSessionPoll')>();
  return { ...real, decideCounterSessionPoll: (input: Parameters<typeof real.decideCounterSessionPoll>[0]) => {
    const d = real.decideCounterSessionPoll(input);
    return d.delayMs > 0 ? { ...d, delayMs: 50 } : d;
  } };
});
vi.mock('../utils/counterIdDocument', async importOriginal => {
  const real = await importOriginal<typeof import('../utils/counterIdDocument')>();
  return { ...real, readIdDocument: async (opts: Parameters<typeof real.readIdDocument>[0]) => {
    if (!readFlags.pending) return real.readIdDocument(opts);
    opts.onUploaded?.(77);
    return { status: 'PENDING', intakeId: 77, name: null, address: null };
  } };
});
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: ({ phase, onTestScan, onTestScanFail, readOk }: { phase: string; onTestScan?: { onClick: () => void };
    onTestScanFail?: { onClick: () => void }; readOk?: boolean }) =>
    <div data-testid="scan-face" data-phase={phase} data-read-ok={String(Boolean(readOk))}>
      {onTestScan && <button data-testid="test-scan" onClick={onTestScan.onClick}>test-scan</button>}
      {onTestScanFail && <button data-testid="test-scan-fail" onClick={onTestScanFail.onClick}>test-scan-fail</button>}</div>,
  WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div>details</div>, SignatureFace: () => <div>signature</div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';
import { SCAN_MIN_SWEEP_MS } from '../utils/counterScanFace';

/**
 * 🔴 光は最低 1 往復（3400ms）走ってから ✓ ／置き直しへ（大王 2026-10-17 問答卡「最少扫一个来回」・D 草稿 v2.1）。
 * 模擬スキャンは答えが<b>すぐ</b>返る —— 今までは押した瞬間に ✓ が出て、光が見えなかった。
 */

const visit = (id: string) => ({ id, step: 'PROFILE', receptionMode: 'STANDARD', testMode: true,
  displayJson: JSON.stringify({ plateNo: '1847', partyKind: undefined }) });
const hang = () => new Promise<never>(() => {});
const doneReading = { status: 'DONE', intakeId: 77, name: '田中 太郎', address: '架空県テスト市一番町1-2-3' };
/** 受付の見張り（引数 2 つ）を外から終わらせる口 */
let endWatch: (v: unknown) => void = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  readFlags.pending = false;
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'INDIVIDUAL' } });
  api.testScan.mockResolvedValue({ intakeId: 77, status: 'DONE' });
  let delivered = false;
  api.current.mockImplementation((...args: unknown[]) => {
    if (args.length >= 2) return new Promise(resolve => { endWatch = resolve; });
    // 読み取りの結果待ち。模擬スキャンの後の最初の 1 回だけ、すぐ読めた結果を返す
    if (api.testScan.mock.calls.length > 0 && !delivered) {
      delivered = true;
      return Promise.resolve({ session: visit('visit-1'), version: 'v1',
        idDocument: doneReading });
    }
    return hang();
  });
  api.poll.mockResolvedValue({ session: visit('visit-1') });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const face = () => screen.getByTestId('scan-face').dataset;
const sleep = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

describe('🔴 光は最低 1 往復', () => {
  it('答えがすぐ返っても、3400ms までは読み取り中のまま（✓ も確認頁も出ない）、その後に ✓', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    const pressedAt = Date.now();
    await waitFor(() => expect(api.testScan).toHaveBeenCalled());
    await sleep(1500);
    expect(face().phase).toBe('READING');
    expect(face().readOk).toBe('false');
    expect(screen.queryByTestId('profile-face')).toBeNull();
    await waitFor(() => expect(face().readOk).toBe('true'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    expect(Date.now() - pressedAt).toBeGreaterThanOrEqual(SCAN_MIN_SWEEP_MS - 150);
    await screen.findByTestId('profile-face', {}, { timeout: 3000 });
  });

  it('読めなかった便も、3400ms までは読み取り中のまま、その後に置き直し（画面が一瞬だけ光って替わらない）', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan-fail'));
    const pressedAt = Date.now();
    await sleep(1500);
    expect(face().phase).toBe('READING');
    await waitFor(() => expect(face().phase).toBe('RETRY'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    expect(Date.now() - pressedAt).toBeGreaterThanOrEqual(SCAN_MIN_SWEEP_MS - 150);
    expect(face().readOk).toBe('false');
  });

  it('🔴 読み取り中に見張りが同じ読みを後端から拾っても、先に確認頁へ入らない（光と ✓ を飛ばさない）', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(api.testScan).toHaveBeenCalled());
    const watches = () => api.current.mock.calls.filter(c => c.length >= 2).length;
    await sleep(200);
    // 押す前から張っていた見張りは、押した後には「古い問い」として捨てられ、張り直される
    const before = watches();
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v1', idDocument: { status: 'NONE' } }); });
    await waitFor(() => expect(watches()).toBeGreaterThan(before), { timeout: 2000 });
    // 張り直した見張りが、いま上げた写しの読み（同じ intakeId）を先に拾った
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v2', idDocument: doneReading }); });
    await sleep(300);
    expect(screen.queryByTestId('profile-face')).toBeNull();
    expect(face().phase).toBe('READING');
    await waitFor(() => expect(face().readOk).toBe('true'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    await screen.findByTestId('profile-face', {}, { timeout: 3000 });
  });

  it('🔴 待つ間に受付が替わったら、前の客の「読めなかった」を次の客の画面へ出さない（置き直し・読み取り中を書かない）', { timeout: 15000 }, async () => {
    // 1 人目の受付が終われば、次の巡回で 2 人目が来る
    api.poll.mockReset();
    api.poll.mockResolvedValueOnce({ session: visit('visit-1') }).mockResolvedValue({ session: visit('visit-2') });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan-fail'));
    const pressedAt = Date.now();
    await sleep(300);
    expect(face().phase).toBe('READING');
    // 光が走っている間に PC が受付を取り消し、すぐ次の客が来た
    await act(async () => { endWatch({ ended: 'CANCELLED', session: null, idDocument: { status: 'NONE' }, version: 'cancelled' }); });
    await waitFor(() => expect(api.current).toHaveBeenCalledWith('visit-2', null), { timeout: 3000 });
    await waitFor(() => expect(face().phase).toBe('IDLE'), { timeout: 3000 });
    // 前の客の待ちが明けた後も、次の客の画面はそのまま
    await sleep(Math.max(0, SCAN_MIN_SWEEP_MS + 400 - (Date.now() - pressedAt)));
    expect(face().phase).toBe('IDLE');
    expect(face().readOk).toBe('false');
  });

  it('🔴 係員待ち（PENDING）で降りた後に届いた読みは、見張りが拾って確認頁へ入れる（標が残って客が止まらない）', { timeout: 15000 }, async () => {
    readFlags.pending = true;
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(face().phase).toBe('WAITING_STAFF'), { timeout: SCAN_MIN_SWEEP_MS + 2000 });
    const watches = () => api.current.mock.calls.filter(c => c.length >= 2).length;
    // 押す前から張っていた見張りは「古い問い」として捨てられ、張り直される
    const before = watches();
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v1', idDocument: { status: 'NONE' } }); });
    await waitFor(() => expect(watches()).toBeGreaterThan(before), { timeout: 2000 });
    // 機械が遅れて読み終えた —— 張り直した見張りがその読み（同じ intakeId）を拾う
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v2', idDocument: doneReading }); });
    await screen.findByTestId('profile-face', {}, { timeout: 3000 });
  });

  it('🔴 読み取り中に PC が一時中断 → 同じ受付で再開したら、見張りは届いた読みを拾う（中断した試みの標が残って客が止まらない・Codex #904 P2）', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(api.testScan).toHaveBeenCalled());
    await sleep(300);
    expect(face().phase).toBe('READING');
    const watches = () => api.current.mock.calls.filter(c => c.length >= 2).length;
    const before = watches();
    // 光が走っている間に PC が一時中断（読みは abort → STALE）。端末の巡回は同じ受付（visit-1）をまた引き取る
    await act(async () => { endWatch({ ended: 'SUSPENDED', session: null, idDocument: { status: 'NONE' }, version: 'suspended' }); });
    await waitFor(() => expect(watches()).toBeGreaterThan(before), { timeout: 3000 });
    await screen.findByTestId('scan-face');
    // 中断の前に上げた写しは、後端で読み終わっていた —— 再開後の見張りがそれを拾って確認頁へ入れる
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v2', idDocument: doneReading }); });
    await screen.findByTestId('profile-face', {}, { timeout: 3000 });
  });

  it('🔴 同じ受付で読み直したら、止めた前の回の待ちが明けても、今の回の標は外さない（今の回の光と ✓ を飛ばさない・A 審査 #904）', { timeout: 15000 }, async () => {
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    const firstPressedAt = Date.now();
    await waitFor(() => expect(api.testScan).toHaveBeenCalledTimes(1));
    await sleep(300);
    // 前の回は答え（読めた）を持ったまま光の 1 往復を待っている。そこで PC が一時中断 → 同じ受付で再開
    const watches = () => api.current.mock.calls.filter(c => c.length >= 2).length;
    let before = watches();
    await act(async () => { endWatch({ ended: 'SUSPENDED', session: null, idDocument: { status: 'NONE' }, version: 'suspended' }); });
    await waitFor(() => expect(watches()).toBeGreaterThan(before), { timeout: 3000 });
    // 客がもう一度押した（今の回の読みは、まだ返らない）
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(api.testScan).toHaveBeenCalledTimes(2));
    expect(Date.now() - firstPressedAt).toBeLessThan(SCAN_MIN_SWEEP_MS - 1000);
    await sleep(200);
    before = watches();
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v1', idDocument: { status: 'NONE' } }); });
    await waitFor(() => expect(watches()).toBeGreaterThan(before), { timeout: 2000 });
    // 前の回の 1 往復が明けた（その回は止められているので何も出さない）
    await sleep(Math.max(0, SCAN_MIN_SWEEP_MS + 300 - (Date.now() - firstPressedAt)));
    // 見張りが今の回の写しの読み（同じ intakeId）を先に拾っても、今の回の光はまだ走っている —— 確認頁へ飛ばない
    await act(async () => { endWatch({ session: visit('visit-1'), version: 'v2', idDocument: doneReading }); });
    await sleep(300);
    expect(screen.queryByTestId('profile-face')).toBeNull();
    expect(face().phase).toBe('READING');
  });
});

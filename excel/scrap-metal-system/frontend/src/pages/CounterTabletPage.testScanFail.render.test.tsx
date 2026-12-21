// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(), capture: vi.fn(),
  testScan: vi.fn(), upload: vi.fn(), ux: vi.fn(), notice: vi.fn() }));
vi.mock('../hooks/useCounterUx', async original => ({ ...await original<object>(), trackCounterUx: api.ux }));
// 光の最低 1 往復（3400ms）は別の試験（scanMinSweep）が守る。ここの主題ではないので 0 にする
vi.mock('../utils/counterScanFace', async original => ({ ...await original<object>(), SCAN_MIN_SWEEP_MS: 0 }));
// 心跳の間隔（本番 30 秒）を縮めて、同じ頁に留まる間の送り直しを試せるようにする
vi.mock('../utils/counterTabletNotice', async original => ({ ...await original<object>(), TABLET_NOTICE_HEARTBEAT_MS: 80 }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared, postCounterTestScan: api.testScan, uploadCounterIdDocument: api.upload, sendCounterTabletNotice: api.notice }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () =>
  ({ videoRef: { current: null }, camera: 'UNAVAILABLE', streamVerdict: null, capture: api.capture, open: vi.fn() }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
type Btn = { onClick: () => void; disabled: boolean };
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: ({ phase, onTestScan, onTestScanFail }: { phase: string; onTestScan?: Btn; onTestScanFail?: Btn }) =>
    <div data-testid="scan-face" data-phase={phase}>
      {onTestScan && <button data-testid="test-scan" disabled={onTestScan.disabled} onClick={onTestScan.onClick}>test-scan</button>}
      {onTestScanFail && <button data-testid="test-scan-fail" disabled={onTestScanFail.disabled} onClick={onTestScanFail.onClick}>test-scan-fail</button>}
    </div>,
  WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: ({ onBack, declaration, fromIdDoc, idName }: { onBack?: (() => void) | null; declaration?: boolean; fromIdDoc?: boolean; idName?: string | null }) =>
    <div data-testid="profile-face" data-declaration={String(Boolean(declaration))} data-from-id={String(Boolean(fromIdDoc))} data-id-name={idName ?? ''}>profile
    {onBack && <button data-testid="profile-back" onClick={onBack}>back</button>}</div>,
  DetailsFace: () => <div>details</div>, SignatureFace: () => <div>signature</div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';
import { onScreenTrace } from '../utils/counterScreenTrace';

/**
 * 「テスト用：読めなかった」（総司令 2026-10-17 09:52 実測・1.0 経由）。
 * 「証明書がない」は読めなかった頁（RETRY）にしか出ないのに、テスト用の平板にはカメラもスキャナも無く、
 * 模擬スキャンは必ず読めるので RETRY へ入る道が無かった（大王 10-16「测试不许强制真扫」に反する）。
 */

const visit = (testMode: boolean) => ({ id: 'visit-1', step: 'PROFILE', receptionMode: 'STANDARD', testMode,
  displayJson: JSON.stringify({ plateNo: '1847', partyKind: undefined }) });
const hang = () => new Promise<never>(() => {});
beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'INDIVIDUAL' } });
  api.current.mockImplementation(hang);
  api.notice.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const phase = () => screen.getByTestId('scan-face').dataset.phase;

describe('テスト用：読めなかった', () => {
  it('🔴 テスト用の受付で押すと「もう一度置いてください」の頁（RETRY）へ入る。撮らない・上げない・模擬スキャンも呼ばない', async () => {
    api.poll.mockResolvedValue({ session: visit(true) });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan-fail'));
    await waitFor(() => expect(phase()).toBe('RETRY'));
    expect(api.capture).not.toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
    expect(api.testScan).not.toHaveBeenCalled();
    // 置き直しの頁からは模擬スキャンで読める（読めた流れも続けて試せる）
    expect((screen.getByTestId('test-scan') as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 営業の受付には釦そのものが無い', async () => {
    api.poll.mockResolvedValue({ session: visit(false) });
    render(<CounterTabletPage />);
    await screen.findByTestId('scan-face');
    expect(screen.queryByTestId('test-scan-fail')).toBeNull();
    expect(screen.queryByTestId('test-scan')).toBeNull();
  });

  it('🔴 読めた後に読み直しへ戻って「読めなかった」を押すと、前の読みを捨てる —— PC が「客が書く」を選べば申告の頁へ移る（Codex #888 P2）', { timeout: 15000 }, async () => {
    const v = visit(true);
    api.poll.mockResolvedValue({ session: v });
    api.testScan.mockResolvedValue({ intakeId: 77, status: 'DONE' });
    let delivered = false;
    // PC が「客が書く」を選んだ後の受付（見張りへ返す）
    const routed = { session: { ...v, displayJson: JSON.stringify({ plateNo: '1847', idExitRoute: 'CUSTOMER_INPUT' }) },
      ended: null, idDocument: { status: 'NONE' }, version: 'v2' };
    let pcChose = false;
    let wakeWatcher: () => void = () => {};
    api.current.mockImplementation((...args: unknown[]) => {
      // 見張り（引数 2 つ）: PC が道を選ぶまで待つ。選んだ後は版 v2 を返し、v2 を名乗る次からは待つ（長ポーリング）
      if (args.length >= 2) {
        if (args[1] === 'v2') return hang();
        if (pcChose) return Promise.resolve(routed);
        return new Promise(resolve => { wakeWatcher = () => resolve(routed); });
      }
      // 読み取りの結果待ち（引数 1 つ）: 模擬スキャンの後に 1 回だけ読めた結果
      if (api.testScan.mock.calls.length > 0 && !delivered) {
        delivered = true;
        return Promise.resolve({ session: v, version: 'v1',
          idDocument: { status: 'DONE', intakeId: 77, name: '田中 太郎', address: '架空県テスト市一番町1-2-3' } });
      }
      return hang();
    });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    fireEvent.click(await screen.findByTestId('profile-back', {}, { timeout: 5000 }));
    fireEvent.click(await screen.findByTestId('test-scan-fail'));
    await waitFor(() => expect(phase()).toBe('RETRY'));
    // 客が「証明書がない」→ PC が「客が書く」を選んだ
    await act(async () => { pcChose = true; wakeWatcher(); });
    // 申告の頁（証件なし）として開く。前の客の読み（田中 太郎）を持ち越さない
    await waitFor(() => expect(screen.getByTestId('profile-face').dataset.declaration).toBe('true'), { timeout: 3000 });
    const face = screen.getByTestId('profile-face');
    expect(face.dataset.fromId).toBe('false');
    expect(face.dataset.idName).toBe('');
    expect(screen.queryByTestId('scan-face')).toBeNull();
  });

  it('🔴 確認頁から「戻る」で読み取りへ戻った後に、遅れて届いた登録の答えが客を確認頁へ引き戻さない（CI 偶発 2026-10-18 #928）', { timeout: 15000 }, async () => {
    const v = visit(true);
    api.poll.mockResolvedValue({ session: v });
    api.testScan.mockResolvedValue({ intakeId: 77, status: 'DONE' });
    let delivered = false;
    api.current.mockImplementation((...args: unknown[]) => {
      if (args.length >= 2) return hang();
      if (api.testScan.mock.calls.length > 0 && !delivered) {
        delivered = true;
        return Promise.resolve({ session: v, version: 'v1',
          idDocument: { status: 'DONE', intakeId: 77, name: '田中 太郎', address: '架空県テスト市一番町1-2-3' } });
      }
      return hang();
    });
    // 読めた後の登録の答えだけ、こちらが放すまで返さない（通信が遅い店頭と同じ）
    const late: Array<() => void> = [];
    api.get.mockImplementation(() => api.testScan.mock.calls.length === 0
      ? Promise.resolve({ selection: { kind: 'INDIVIDUAL' } })
      : new Promise(resolve => { late.push(() => resolve({ selection: { kind: 'INDIVIDUAL' } })); }));
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    fireEvent.click(await screen.findByTestId('profile-back', {}, { timeout: 5000 }));
    await screen.findByTestId('scan-face');
    // 母数: 読めた後の登録の答えが本当に宙に浮いている（0 件なら下の断言は空転する）
    await waitFor(() => expect(late.length).toBeGreaterThan(0));
    await act(async () => { late.splice(0).forEach(release => release()); });
    expect(screen.getByTestId('scan-face')).toBeTruthy();
    expect(screen.queryByTestId('profile-face')).toBeNull();
  });
});

describe('読めなかった理由の印（2026-10-17 1.1 依頼）', () => {
  it('🔴 「テスト用：読めなかった」は test-button の印だけを残し、本番の「撮れない」の数へ混ぜない', async () => {
    const tags: string[] = [];
    const off = onScreenTrace((tag) => { tags.push(tag); });
    try {
      api.poll.mockResolvedValue({ session: visit(true) });
      render(<CounterTabletPage />);
      await waitReceptionSettled(api.current, 'visit-1');
      fireEvent.click(await screen.findByTestId('test-scan-fail'));
      await waitFor(() => expect(phase()).toBe('RETRY'));
      expect(tags).toEqual(['id-read:no-frame:test-button']);
    } finally {
      off();
    }
  });
});

describe('押した釦に焦点を残さない（A #891 P3）', () => {
  it('🔴 指で押した（detail:1）釦から焦点が外れる。キーボード（detail:0）なら残す', async () => {
    api.poll.mockResolvedValue({ session: visit(true) });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    const btn = await screen.findByTestId('test-scan-fail') as HTMLButtonElement;
    act(() => btn.focus());
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn, { detail: 0 });
    expect(document.activeElement).toBe(btn);
    const again = await screen.findByTestId('test-scan') as HTMLButtonElement;
    act(() => again.focus());
    expect(document.activeElement).toBe(again);
    fireEvent.click(again, { detail: 1 });
    expect(document.activeElement).not.toBe(again);
  });
});

describe('読めなかった回数の記録（OCR iPad 流程改版 第①便）', () => {
  it('🔴 同じ受付で読めなかった 1 回目・2 回目・3 回目を別の控件名で記録する（4 回目以降は third のまま）', async () => {
    api.poll.mockResolvedValue({ session: visit(true) });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    const retries = () => api.ux.mock.calls.filter(c => String(c[1]).startsWith('scan-retry-')).map(c => c[1]);
    for (let i = 0; i < 4; i++) {
      fireEvent.click(await screen.findByTestId('test-scan-fail'));
      await waitFor(() => expect(retries()).toHaveLength(i + 1));
    }
    expect(retries()).toEqual(['scan-retry-first', 'scan-retry-second', 'scan-retry-third', 'scan-retry-third']);
    expect(api.ux.mock.calls.filter(c => String(c[1]).startsWith('scan-retry-')).every(c => c[0] === 'TAP')).toBe(true);
  });
});

describe('PC へ知らせる（OCR iPad 流程改版 第②便）', () => {
  const sent = () => api.notice.mock.calls.map(c => ({ id: c[0], ...(c[1] as { page: string; flags: string[] }) }));

  it('🔴 読めなかった 3 回目で SCAN_FAIL_3 を送る（2 回目までは送らない）・届かなくても画面は変わらない', async () => {
    api.poll.mockResolvedValue({ session: visit(true) });
    api.notice.mockRejectedValue(new Error('offline'));
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    await waitFor(() => expect(sent().some(n => n.page === 'scan')).toBe(true));
    expect(sent().every(n => n.id === 'visit-1')).toBe(true);
    for (let i = 0; i < 2; i++) {
      fireEvent.click(await screen.findByTestId('test-scan-fail'));
      await waitFor(() => expect(phase()).toBe('RETRY'));
    }
    expect(sent().some(n => n.flags.includes('SCAN_FAIL_3'))).toBe(false);
    fireEvent.click(await screen.findByTestId('test-scan-fail'));
    await waitFor(() => expect(sent().some(n => n.flags.includes('SCAN_FAIL_3'))).toBe(true));
    // 送るのが失敗しても客の画面は読めなかった頁のまま（止めない・窓を出さない）
    expect(phase()).toBe('RETRY');
  });

  it('🔴 同じ頁に留まっている間も送り直す（後端の再起動で内存の知らせが消えても角標が戻る・A #1537 意見①）', async () => {
    api.poll.mockResolvedValue({ session: visit(true) });
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    await waitFor(() => expect(sent().some(n => n.page === 'scan')).toBe(true));
    const first = sent().filter(n => n.page === 'scan').length;
    await waitFor(() => expect(sent().filter(n => n.page === 'scan').length).toBeGreaterThanOrEqual(first + 2), { timeout: 2000 });
    expect(phase()).toBe('IDLE');
  });

  it('🔴 大王 12-21: 後端が「もう終了」（404）と答えたら、その頁ではもう送らない。通信の失敗なら送り続ける', async () => {
    const wait = (ms: number) => act(async () => { await new Promise(r => { setTimeout(r, ms); }); });
    api.poll.mockResolvedValue({ session: visit(true) });
    api.notice.mockRejectedValue(Object.assign(new Error('ended'), { response: { status: 404 } }));
    const { unmount } = render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    await waitFor(() => expect(sent().length).toBeGreaterThan(0));
    await wait(100);
    const settled = sent().length;
    await wait(400);                                  // 拍 5 つぶん
    expect(sent().length).toBe(settled);
    unmount();
    api.notice.mockReset().mockRejectedValue(new Error('offline'));
    render(<CounterTabletPage />);
    await waitFor(() => expect(sent().length).toBeGreaterThanOrEqual(3), { timeout: 3000 });
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), step: vi.fn(), declared: vi.fn(), capture: vi.fn(),
  testScan: vi.fn(), upload: vi.fn(), scanner: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  markCounterStep: api.step, saveCounterDeclared: api.declared, postCounterTestScan: api.testScan, uploadCounterIdDocument: api.upload }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: (active: boolean) => {
  api.scanner(active); return { videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() };
} }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: ({ onRead, onTestScan, onTestScanReturning }: { onRead: () => void; onTestScan?: { onClick: () => void }; onTestScanReturning?: { onClick: () => void } }) =>
    <div data-testid="scan-face"><button onClick={onRead}>read</button>{onTestScan && <button data-testid="test-scan" onClick={onTestScan.onClick}>test-scan</button>}
      {onTestScanReturning && <button data-testid="test-scan-returning" onClick={onTestScanReturning.onClick}>test-scan-returning</button>}</div>,
  WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div>details</div>, SignatureFace: () => <div>signature</div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';

const visit = (testMode: boolean) => ({ id: 'visit-1', step: 'PROFILE', receptionMode: 'STANDARD', testMode,
  displayJson: JSON.stringify({ plateNo: '1847', partyKind: undefined }) });
const hang = () => new Promise<never>(() => {});
beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'INDIVIDUAL' } });
  api.testScan.mockResolvedValue({ intakeId: 77, status: 'DONE' });
  // 模擬スキャンを呼んだ後の最初の 1 回だけ読み取り結果を返し、あとは待たせる（毎回即答すると巡回が詰まる）
  let delivered = false;
  api.current.mockImplementation(() => {
    if (api.testScan.mock.calls.length > 0 && !delivered) {
      delivered = true;
      return Promise.resolve({ session: visit(true), version: 'v1',
        idDocument: { status: 'DONE', intakeId: 77, name: '田中 太郎', address: '架空県テスト市一番町1-2-3' } });
    }
    return hang();
  });
  api.poll.mockImplementation(hang);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('OCR 端の模擬スキャン（テスト用受付コードの受付だけ）', () => {
  it('テストの回では釦が出て、押すと撮影も画像の送信もせず模擬スキャンの端点だけを呼ぶ', async () => {
    api.poll.mockResolvedValueOnce({ session: visit(true) }).mockImplementation(hang);
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan'));
    await waitFor(() => expect(api.testScan).toHaveBeenCalledExactlyOnceWith('visit-1', 'NEW'));
    expect(api.capture).not.toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
  });
  it('「前に来た客」は同じ模擬の端点へ RETURNING を渡す（大王 2026-11-02「选情况再扫」）', async () => {
    api.poll.mockResolvedValueOnce({ session: visit(true) }).mockImplementation(hang);
    render(<CounterTabletPage />);
    await waitReceptionSettled(api.current, 'visit-1');
    fireEvent.click(await screen.findByTestId('test-scan-returning'));
    await waitFor(() => expect(api.testScan).toHaveBeenCalledExactlyOnceWith('visit-1', 'RETURNING'));
    expect(api.capture).not.toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
  });
  it('営業の回（testMode=false）には釦そのものを渡さない', async () => {
    api.poll.mockResolvedValueOnce({ session: visit(false) }).mockImplementation(hang);
    render(<CounterTabletPage />);
    await screen.findByTestId('scan-face');
    expect(screen.queryByTestId('test-scan')).toBeNull();
    expect(screen.queryByTestId('test-scan-returning')).toBeNull();
  });
});

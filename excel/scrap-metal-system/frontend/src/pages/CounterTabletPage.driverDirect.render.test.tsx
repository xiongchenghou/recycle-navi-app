// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(), confirmRegistration: vi.fn(),
  step: vi.fn(), declared: vi.fn(), capture: vi.fn(), signature: vi.fn(), confirm: vi.fn(), scanner: vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirmRegistration,
  markCounterStep: api.step, saveCounterDeclared: api.declared,
  postCounterSignature: api.signature, confirmCounterSession: api.confirm }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: (active: boolean) => {
  api.scanner(active); return { videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: api.capture, open: vi.fn() };
} }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face">scanning</div>, WaitForOperatorFace: () => <div>operator</div>,
  ProfileFace: () => <div data-testid="profile-face">profile</div>,
  DetailsFace: () => <div data-testid="details-face">details</div>,
  SignatureFace: ({ driverSummary }: { driverSummary?: { driverName: string; companyName: string } }) =>
    <div data-testid="signature-face"><span data-testid="driver-name">{driverSummary?.driverName}</span><span data-testid="driver-company">{driverSummary?.companyName}</span></div>,
}));
import CounterTabletPage from './CounterTabletPage';

const stamp = { customerId: 7, contactId: 21, newIntakeId: 99, driverName: '山田 太郎', companyName: '架空運送株式会社', driverVersion: 'v1', adoptedAt: '2026-10-08T10:00:00' };
const direct = (extra: Record<string, unknown> = {}) => ({ id: 'direct-1', step: 'PROFILE', receptionMode: 'STANDARD', displayJson: JSON.stringify({
  partyKind: 'CORPORATE', company: { name: '架空運送株式会社' }, contact: { id: 21, name: '山田 太郎' }, plateNo: '1847', driverDirectSign: stamp, ...extra }) });
const hang = () => new Promise<never>(() => {});
beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'CORPORATE' } });
  api.current.mockImplementation(hang);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('司機直接署名: OCR 端（Q-21 (d)）', () => {
  it('印があれば読み取り・申告の頁へ行かず、1 度だけ署名へ直行し、司機名と会社名を署名面へ渡す', async () => {
    api.poll.mockResolvedValue({ session: direct() });
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('signature-face')).toBeTruthy();
    expect(screen.getByTestId('driver-name').textContent).toBe('山田 太郎');
    expect(screen.getByTestId('driver-company').textContent).toBe('架空運送株式会社');
    await act(async () => { await Promise.resolve(); });
    expect(api.step).toHaveBeenCalledTimes(1);
    expect(api.step.mock.calls[0].slice(0, 2)).toEqual(['direct-1', 'SIGNATURE']);
    expect(api.step.mock.calls[0][2] ?? null).toBeNull();   // declaredJson を渡さない（申告はサーバーが作る）
    expect(api.declared).not.toHaveBeenCalled();
    expect(api.select).not.toHaveBeenCalled(); expect(api.confirmRegistration).not.toHaveBeenCalled();   // 登録形式の自動選択も走らない
    expect(screen.queryByTestId('profile-face')).toBeNull();
  });
  it('印が無い受付は従来どおり自動では署名へ進まない', async () => {
    const plain = direct(); const display = JSON.parse(plain.displayJson); delete display.driverDirectSign;
    api.poll.mockResolvedValue({ session: { ...plain, displayJson: JSON.stringify(display) } });
    render(<CounterTabletPage />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(api.step).not.toHaveBeenCalledWith('direct-1', 'SIGNATURE');
  });
  it('サーバーが 409（陈旧画面）を返したら自動再試行しない（同じ印で 1 度きり）', async () => {
    api.step.mockRejectedValue(Object.assign(new Error('司機の旧写しが更新されました'), { response: { status: 409, data: { message: '司機の旧写しが更新されました' } } }));
    api.poll.mockResolvedValue({ session: direct() });
    // 受付の読み直し（現在の受付の取得）で表示が変わって届く。印は同じ
    api.current.mockResolvedValueOnce({ session: direct({ plateNo: '1850' }), version: 'v1' }).mockImplementation(hang);
    render(<CounterTabletPage />);
    await waitFor(() => expect(api.step).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    expect(api.current).toHaveBeenCalled();   // 実際に読み直しが起きた上で、
    expect(api.step).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('signature-face')).toBeNull();
  });
});

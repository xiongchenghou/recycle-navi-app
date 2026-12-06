// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

/**
 * 署名中に PC が明細を送った（大王 2026-10-10「pc明细录完点击发送后，还要是经过25秒左右等待，才会在Ocr的Ipad上显示」）。
 *
 * <p>本番 10-10 15:46 の受付: 15:46:11 に PC が明細を送り、客は署名中。15:46:23 に署名して明細の頁へ ——
 * 明細が出たのは 15:46:49（長ポーリングの期限 26 秒後）、客の確認は 15:46:54。
 * 署名中は内容を当てない（筆の下で再描画しない）のに、版だけは進めていたので、
 * 次の問い合わせは「もう持っている」扱いで期限まで待たされていた。</p>
 *
 * <p>ここでは長ポーリングの 2 回目以降を<b>永久に返さない</b>（＝本番の 25 秒待ち）。
 * それでも署名の頁を離れた瞬間に、署名中に届いていた明細が出ること。</p>
 */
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
  DetailsFace: ({ items, total }: { items: { productName?: string }[]; total?: number }) =>
    <div data-testid="details-face"><span data-testid="details-count">{items.length}</span><span data-testid="details-total">{total ?? ''}</span></div>,
  SignatureFace: ({ onSubmit }: { onSubmit: (d: unknown) => void }) => <div data-testid="signature-face">
    <button data-testid="sign" onClick={() => onSubmit({ pngBase64: 'iVBORw0KGgo=', strokes: [], width: 10, height: 10,
      summary: { pointCount: 30, strokeCount: 2, durationMs: 900, hasPressure: false, inputKind: 'touch' } })}>sign</button>
  </div>,
}));
import CounterTabletPage from './CounterTabletPage';

// 司機直接署名の受付は読み取り・申告の頁を通らず署名へ直行する（いちばん短く署名の段へ入れる形）
const stamp = { customerId: 7, contactId: 21, newIntakeId: 99, driverName: '山田 太郎', companyName: '架空運送株式会社', driverVersion: 'v1', adoptedAt: '2026-10-10T15:46:00' };
const base = { partyKind: 'CORPORATE', company: { name: '架空運送株式会社' }, contact: { id: 21, name: '山田 太郎' }, plateNo: '1847', driverDirectSign: stamp };
const session = (display: Record<string, unknown>) => ({ id: 'sign-1', step: 'PROFILE', receptionMode: 'STANDARD', displayJson: JSON.stringify(display) });
const withDetails = { ...base, items: [{ productName: '銅', netWeight: '10.0', unitPrice: '1,000', amount: '10,000' }, { productName: '真鍮', netWeight: '5.0', unitPrice: '600', amount: '3,000' }], total: '13,000' };
const hang = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.clearAllMocks();
  api.step.mockResolvedValue(undefined); api.declared.mockResolvedValue(undefined); api.signature.mockResolvedValue(undefined);
  api.get.mockResolvedValue({ selection: { kind: 'CORPORATE' } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('署名中に PC が送った明細（10-10 本番 25 秒）', () => {
  it('🔴 署名の頁を離れた瞬間に出す —— 次の長ポーリングの答え（25 秒後）を待たない', async () => {
    // 1 回目の問い合わせ（＝PC が明細を送った知らせ）は、客が署名の頁に居る間に届かせる
    let pushDetails: (v: unknown) => void = () => {};
    api.current.mockImplementationOnce(() => new Promise(r => { pushDetails = r; })).mockImplementation(hang);
    api.poll.mockResolvedValue({ session: session(base) });
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('signature-face')).toBeTruthy();
    await waitFor(() => expect(api.current).toHaveBeenCalledTimes(1));
    await act(async () => { pushDetails({ session: { ...session(withDetails), step: 'SIGNATURE' }, version: 'v-details', idDocument: { status: 'NONE' } }); });
    // 署名中は当てない（筆の下で再描画しない）—— ここは今までどおり
    expect(screen.getByTestId('signature-face')).toBeTruthy();
    // 2 回目以降は返ってこない（本番では期限の 25 秒まで返らなかった）
    await waitFor(() => expect(api.current).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByTestId('sign'));
    await waitFor(() => expect(api.step.mock.calls.some(c => c[0] === 'sign-1' && c[1] === 'DETAILS')).toBe(true));
    expect(await screen.findByTestId('details-face')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('details-count').textContent).toBe('2'));
    expect(screen.getByTestId('details-total').textContent).toBe('13,000');
    expect(api.current).toHaveBeenCalledTimes(2);   // 新しい答えを受け取らずに出した
  });

  it('署名の後に届いた明細はその場で出る（陽性対照：この組み立てで明細が出せること）', async () => {
    let pushDetails: (v: unknown) => void = () => {};
    api.current.mockImplementationOnce(() => new Promise(r => { pushDetails = r; })).mockImplementation(hang);
    api.poll.mockResolvedValue({ session: session(base) });
    render(<CounterTabletPage />);
    expect(await screen.findByTestId('signature-face')).toBeTruthy();
    await waitFor(() => expect(api.current).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('sign'));
    expect(await screen.findByTestId('details-face')).toBeTruthy();
    expect(screen.getByTestId('details-count').textContent).toBe('0');
    await act(async () => { pushDetails({ session: { ...session(withDetails), step: 'DETAILS' }, version: 'v-details', idDocument: { status: 'NONE' } }); });
    await waitFor(() => expect(screen.getByTestId('details-count').textContent).toBe('2'));
  });
});

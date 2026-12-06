// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { REVIEW_BIG_HOLD_MS, REVIEW_SHOWN_AFTER_MS } from '../utils/counterReviewAsk';
import { DONE_FACE_MS } from '../utils/counterDrinkPerk';

/**
 * 裁定 294〔仮番〕（大王 11-19 問答卡 3 問）: 口コミの大きい QR を印刷の後も 20 秒残す・完了の角から開き直せる・
 * 完了の画面の間に次の受付が来たらすぐ閉じて引き取る。頁を描いて時計を進める ——
 * 純関数と部品の試験では「頁が openAtStart を渡しているか」「完了の画面の間も次の受付を聞いているか」が見えない（A #1755 の R1）。
 */
const URL = 'https://search.google.com/local/writereview?placeid=TEST_PLACE';
const api = vi.hoisted(() => ({
  poll: vi.fn(), current: vi.fn(), step: vi.fn(), confirm: vi.fn(), shown: vi.fn(),
  phase: 'details' as 'details' | 'ended',
}));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: vi.fn(),
  markCounterStep: api.step, saveCounterDeclared: vi.fn().mockResolvedValue(undefined),
  confirmCounterSession: api.confirm, markCounterReviewShown: api.shown }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () => ({ videoRef: { current: null }, camera: 'ready', streamVerdict: null, capture: vi.fn(), open: vi.fn() }) }));
vi.mock('../hooks/useCounterWaitSlot', () => ({ useCounterWaitSlot: () => ({ show: false }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成店舗' } }) }));
vi.mock('../components/counter/CounterFaces', () => ({
  FaceLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FacePrimary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  FaceSecondary: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
  ScanFace: () => <div data-testid="scan-face" />, WaitForOperatorFace: () => <div>operator</div>, ProfileFace: () => <div data-testid="profile-face" />,
  SignatureFace: () => <div data-testid="signature-face" />,
  // 明細の席: 口コミの札が渡されたら「載った」を親へ返す（本物の札は 3 秒で返す・ここは時計を進めて同じにする）
  DetailsFace: ({ onConfirm, awaitingPc, reviewUrl, onReviewShown }: { onConfirm: () => void; awaitingPc: boolean; reviewUrl?: string | null; onReviewShown?: () => void }) => (
    <div data-testid="details-face"><button onClick={onConfirm}>confirm-details</button><span>{awaitingPc ? 'waiting-pc' : ''}</span>
      {reviewUrl && <button data-testid="mock-review-card" onClick={onReviewShown}>card</button>}</div>),
}));
import CounterTabletPage from './CounterTabletPage';

const display = { partyKind: 'CORPORATE', company: { name: '合成会社' }, plateNo: '1847', companyCheck: { state: 'CONFIRMED', companyId: 7 },
  idExitRoute: 'CUSTOMER_INPUT', detailsRev: 'revision-1', detailsTotalYen: 1000, total: '¥1,000', items: [{ productName: '合成鉄', amount: '¥1,000' }] };
const session = { id: 'review-1', step: 'DETAILS', receptionMode: 'CORPORATE_QUICK', displayJson: JSON.stringify(display) };
const next = { ...session, id: 'review-2', step: 'SIGNATURE' };
let nextReady = false;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  api.phase = 'details';
  nextReady = false;
  // 待機の長ポーリング: 最初は review-1。その後は nextReady まで空振り（本物は 25 秒抱える・ここは 1 秒）
  let first = true;
  api.poll.mockImplementation(async () => {
    if (first) { first = false; return { session }; }
    await new Promise(r => setTimeout(r, 1_000));
    if (nextReady) { nextReady = false; return { session: next }; }
    throw Object.assign(new Error('idle'), { response: { status: 204 } });
  });
  api.current.mockImplementation(async () => {
    await new Promise(r => setTimeout(r, 500));
    return api.phase === 'ended'
      ? { session: null, ended: 'COMPLETED', idDocument: { status: 'NONE', name: null, address: null }, version: 'v3' }
      : { session, idDocument: { status: 'NONE', name: null, address: null }, version: 'v2', reviewAsk: 'FULL', reviewUrl: URL };
  });
  api.step.mockResolvedValue(undefined); api.confirm.mockResolvedValue(undefined); api.shown.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 500) await act(async () => { vi.advanceTimersByTime(Math.min(500, left)); });
}

/** 明細を確定 → 口コミの札が載って 3 秒 → 係員が印刷して受付が閉じる、まで進める */
async function confirmSeeCardAndPrint() {
  render(<CounterTabletPage />);
  fireEvent.click(await screen.findByText('confirm-details'));
  expect(await screen.findByText('waiting-pc')).toBeTruthy();
  const card = await screen.findByTestId('mock-review-card');
  await advance(REVIEW_SHOWN_AFTER_MS);
  fireEvent.click(card);
  api.phase = 'ended';
  await advance(3_000);
  expect(screen.getByTestId('counter-done')).toBeTruthy();
}

describe('裁定 294: 印刷の後の口コミの大きい QR', () => {
  it('🔴 大きい画面を見た客は、完了の画面で大きい QR が開いたまま 20 秒残り、その後に待機へ戻る', async () => {
    await confirmSeeCardAndPrint();
    expect(screen.getByTestId('counter-review-big')).toBeTruthy();
    await advance(DONE_FACE_MS + 2_000);   // ふだんの 8 秒では閉じない
    expect(screen.getByTestId('counter-review-big')).toBeTruthy();
    await advance(REVIEW_BIG_HOLD_MS);
    expect(screen.queryByTestId('counter-review-big')).toBeNull();
    expect(screen.queryByTestId('counter-done')).toBeNull();
  }, 30_000);

  it('🔴 とじた後も角から大きい QR へ戻れる', async () => {
    await confirmSeeCardAndPrint();
    fireEvent.click(screen.getByTestId('counter-review-big-close'));
    expect(screen.queryByTestId('counter-review-big')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-review-small'));
    expect(screen.getByTestId('counter-review-big')).toBeTruthy();
  }, 30_000);

  it('🔴 完了の画面の間に次の受付が来たら、すぐ閉じて引き取る（20 秒待たせない）', async () => {
    await confirmSeeCardAndPrint();
    expect(screen.getByTestId('counter-review-big')).toBeTruthy();
    nextReady = true;
    await advance(2_000);
    expect(screen.queryByTestId('counter-done')).toBeNull();
    expect(screen.queryByTestId('counter-review-big')).toBeNull();
    expect(screen.getByTestId('signature-face')).toBeTruthy();
  }, 30_000);
});

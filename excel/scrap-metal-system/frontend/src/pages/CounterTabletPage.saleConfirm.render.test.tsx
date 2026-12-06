// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), post: vi.fn() }));
vi.mock('../api/counterAgent', async original => ({
  ...await original<object>(),
  getCounterCredential: () => 'synthetic-device-key', getCounterDeviceName: () => '合成受付', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, postSaleDetailConfirmation: api.post,
}));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../stores/useCompanySettingsStore', () => ({
  useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ fetch: () => Promise.resolve(), settings: { companyName: '合成会社' } }),
}));
// 署名の筆跡は jsdom では描けない。販売の署名面かどうかと、確認釦から出る payload だけを見る
vi.mock('../components/counter/CounterFaces', async original => ({
  ...await original<object>(),
  SignatureFace: ({ sale, onSubmit, onBack }: { sale?: boolean; onSubmit: (d: unknown) => void; onBack: (() => void) | null; children?: ReactNode }) =>
    <div data-testid="sign-face" data-sale={String(sale === true)}>
      <button onClick={() => onSubmit({ pngBase64: 'data:image/png;base64,AAAA', summary: { pointCount: 30, strokeCount: 2 }, width: 700, height: 240 })}>sign-now</button>
      {onBack && <button onClick={onBack}>sign-back</button>}
    </div>,
}));
import CounterTabletPage from './CounterTabletPage';

const display = (rev: string, total: number, extra: Record<string, unknown> = {}) => JSON.stringify({
  mode: 'SALE', name: '合成販売先', plateNo: '1234', taxRate: 10, subtotal: '¥1', tax: '¥0', total: `¥${total}`,
  items: [{ productName: '合成鉄', netWeight: '1 kg', unitPrice: '¥100', amount: '¥100', priceTaxMode: 'EXCL' }],
  detailsSync: { rev, total, ...extra },
});
const session = (json: string) => ({ id: 'sale-1', plateNo: '1234', step: 'DETAILS', status: 'IN_PROGRESS', displayJson: json });
const reply = (json: string | null, ended?: string) => ({ session: json ? session(json) : null, ended, idDocument: { status: 'NONE' }, version: `v-${json}-${ended}` });
/** PC が閉じた後の後端: 確認が閉じた受付は待機の引き取り（claimPending → confirmedResident）にもう出ない（同じ
 *  CounterDetailConfirmations.active が AWAITING_PC と常駐戻しの両方を決める）。待機の長ポーリングは何も返さず抱えたまま。
 *  ⚠️ 引き取りの mock に閉じた受付を返させ続けると、お礼の直後に同じ受付を拾い直して明細が戻る —— 全量の時だけ赤い揺れになっていた */
const pcClosed = (current: unknown) => { api.current.mockResolvedValue(current); api.poll.mockReturnValue(new Promise(() => {})); };
/** お礼が出た直後の一瞬だけでなく、待機の引き取りが一巡する間も明細が戻らないことを見る（拾い直しを毎回赤にする） */
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 300)); });

beforeEach(() => {
  vi.clearAllMocks();
  api.poll.mockReset().mockResolvedValue({ session: session(display('r1', 100)) });
  api.current.mockReset().mockResolvedValue(reply(display('r1', 100)));
  api.post.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

async function open() {
  render(<CounterTabletPage />);
  return await screen.findByTestId('counter-sale-ok');
}

describe('販売の確認＋署名（iPad）', () => {
  it('確認 → 販売用の署名面 → 提出で、客が見た版・合計を送り、確認済みの緑条が残る', async () => {
    fireEvent.click(await open());
    const sign = await screen.findByTestId('sign-face');
    expect(sign.dataset.sale).toBe('true');
    fireEvent.click(screen.getByText('sign-now'));
    await screen.findByTestId('counter-sale-confirmed');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'sale-1', rev: 'r1', total: 100, imagePngBase64: 'data:image/png;base64,AAAA',
      imageWidth: 700, imageHeight: 240, pointCount: 30, strokeCount: 2 }));
    // 客側に閉じる・戻る・もう一度確認の釦は無い（言語釦など枠の釦は別）
    expect(screen.queryByTestId('counter-sale-ok')).toBeNull();
    expect(screen.queryAllByRole('button').filter(b => /閉じる|戻る|もう一度/.test(b.textContent ?? ''))).toHaveLength(0);
  });
  it('署名の頁から戻れる（確認を取り消して明細へ）', async () => {
    fireEvent.click(await open());
    fireEvent.click(await screen.findByText('sign-back'));
    expect(await screen.findByTestId('counter-sale-ok')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });
  it('再読込しても確認済み: 後端の印（confirmedRev・confirmedTotal）だけで緑条を出す', async () => {
    const confirmed = display('r1', 100, { confirmedRev: 'r1', confirmedTotal: 100 });
    api.poll.mockResolvedValue({ session: session(confirmed) });
    api.current.mockResolvedValue(reply(confirmed));
    render(<CounterTabletPage />);
    await screen.findByTestId('counter-sale-confirmed');
    expect(screen.queryByTestId('counter-sale-ok')).toBeNull();
  });
  it('署名中に PC が明細を直した: 見ていない金額に署名させず、確認し直しを求める', async () => {
    fireEvent.click(await open());
    await screen.findByTestId('sign-face');
    api.current.mockResolvedValue(reply(display('r2', 150)));
    await waitFor(() => expect(screen.queryByTestId('sign-face')).toBeNull(), { timeout: 6000 });
    expect((await screen.findByTestId('counter-sale-error')).textContent).toContain('もう一度');
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-sale-ok')).toBeTruthy();
  });
  it('後端が 409（明細が更新された）→ 署名面を閉じて確認し直し。送れない（通信）→ 署名面のまま・もう一度書ける', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 409 } });
    fireEvent.click(await open());
    fireEvent.click(await screen.findByText('sign-now'));
    expect((await screen.findByTestId('counter-sale-error')).textContent).toContain('もう一度');
    expect(screen.queryByTestId('sign-face')).toBeNull();
    api.post.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(screen.getByTestId('counter-sale-ok'));
    fireEvent.click(await screen.findByText('sign-now'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('sign-face')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('送信できませんでした');   // 署名の頁でも理由が見える（A 査読 #594 P2）
  });
  it('応答が落ちても後端が控えていれば（次の読みで確認済み）、署名の頁に居座らず緑条へ（A 査読 #594 P2）', async () => {
    api.post.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(await open());
    fireEvent.click(await screen.findByText('sign-now'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('sign-face')).toBeTruthy();
    api.current.mockResolvedValue(reply(display('r1', 100, { confirmedRev: 'r1', confirmedTotal: 100 })));
    await screen.findByTestId('counter-sale-confirmed', undefined, { timeout: 7000 });
    expect(screen.queryByTestId('sign-face')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  }, 20000);
  it('PC が閉じると（後端が COMPLETED を返す）明細を下げてお礼へ。閉じるまでは 2 秒おきに聞く', async () => {
    const confirmed = display('r1', 100, { confirmedRev: 'r1', confirmedTotal: 100 });
    api.poll.mockResolvedValue({ session: session(confirmed) });
    api.current.mockResolvedValue(reply(confirmed));
    render(<CounterTabletPage />);
    await screen.findByTestId('counter-sale-confirmed');
    const before = api.current.mock.calls.length;
    await waitFor(() => expect(api.current.mock.calls.length).toBeGreaterThan(before + 1), { timeout: 7000 });   // 版を名乗らず即答させる（待機中）
    expect(api.current.mock.calls.at(-1)?.[1]).toBeNull();
    pcClosed(reply(null, 'COMPLETED'));
    await waitFor(() => expect(screen.queryByTestId('counter-sale-confirmed')).toBeNull(), { timeout: 7000 });
    expect(screen.queryByTestId('counter-sale-table')).toBeNull();
    await screen.findByText('お取引が完了しました');   // 確認済みで待っていた客にはお礼（黙って消さない）
    await settle();
    expect(screen.queryByTestId('counter-sale-confirmed')).toBeNull();
    expect(screen.queryByTestId('counter-sale-table')).toBeNull();
    expect(screen.getByText('お取引が完了しました')).toBeTruthy();
  }, 20000);
  it('確認済みの間は 10 分の無操作でも覆わず・捨てず、待機へ戻らない（PC が閉じるまで）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const confirmed = display('r1', 100, { confirmedRev: 'r1', confirmedTotal: 100 });
      api.poll.mockResolvedValue({ session: session(confirmed) });
      api.current.mockResolvedValue(reply(confirmed));
      render(<CounterTabletPage />);
      await screen.findByTestId('counter-sale-confirmed');
      await act(async () => { await vi.advanceTimersByTimeAsync(11 * 60 * 1000); });
      expect(screen.queryByTestId('counter-veil')).toBeNull();   // 客が席を離れた覆い（3 分）も出さない
      expect(screen.getByTestId('counter-sale-confirmed')).toBeTruthy();
      expect(screen.getByTestId('counter-sale-table').textContent).toContain('合成鉄');
    } finally { vi.useRealTimers(); }
  });
});

/* ── 買取: iPad を再読込・再接続しても、確認済みなら常駐へ戻る（後端が COMPLETED の買取を DETAILS で返す） ── */
describe('買取の確認済み常駐（再読込・再接続）', () => {
  const purchase = (extra: Record<string, unknown> = {}) => JSON.stringify({
    mode: 'PURCHASE', name: '合成客', plateNo: '1234', total: '¥100',
    items: [{ productName: '合成銅', netWeight: '1 kg', unitPrice: '¥100', amount: '¥100' }],
    detailsSync: { rev: 'r1', total: 100, ...extra },
  });
  const restored = (json: string) => ({ id: 'buy-1', plateNo: '1234', step: 'DETAILS', status: 'IN_PROGRESS', displayJson: json });
  const confirmed = () => purchase({ confirmedRev: 'r1', confirmedTotal: 100 });

  it('再読込後も確認済みの明細と緑の確認条が出て、覆い（3 分）に落ちない。PC が閉じるまで 2 秒おきに待つ', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.poll.mockResolvedValue({ session: restored(confirmed()) });
      api.current.mockResolvedValue({ session: null, ended: 'AWAITING_PC', idDocument: { status: 'NONE' }, version: 'v-await' });
      render(<CounterTabletPage />);
      await screen.findByTestId('counter-details-confirmed');
      expect(screen.queryByTestId('counter-details-ok')).toBeNull();   // 確認し直しを求めない
      await act(async () => { await vi.advanceTimersByTimeAsync(3.5 * 60 * 1000); });
      expect(screen.queryByTestId('counter-veil')).toBeNull();
      expect(screen.getByTestId('counter-details-confirmed')).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
  it('確認の印が無い（未確認の）買取は、これまでどおり確認釦を出す', async () => {
    api.poll.mockResolvedValue({ session: restored(purchase()) });
    api.current.mockReturnValue(new Promise(() => {}));   // 長ポーリングは返らない（即答を返し続けると描画が回り続ける）
    render(<CounterTabletPage />);
    await screen.findByTestId('counter-details-ok');
    expect(screen.queryByTestId('counter-details-confirmed')).toBeNull();
  });
  it('PC が閉じる（後端が COMPLETED）と、お礼へ。常駐は戻らない', async () => {
    api.poll.mockResolvedValue({ session: restored(confirmed()) });
    api.current.mockResolvedValue({ session: null, ended: 'AWAITING_PC', idDocument: { status: 'NONE' }, version: 'v-a' });
    render(<CounterTabletPage />);
    await screen.findByTestId('counter-details-confirmed');
    pcClosed({ session: null, ended: 'COMPLETED', idDocument: { status: 'NONE' }, version: 'v-c' });
    await screen.findByText('お取引が完了しました', undefined, { timeout: 7000 });
    expect(screen.queryByTestId('counter-details-confirmed')).toBeNull();
    await settle();
    expect(screen.queryByTestId('counter-details-confirmed')).toBeNull();
    expect(screen.getByText('お取引が完了しました')).toBeTruthy();
  }, 20000);
});


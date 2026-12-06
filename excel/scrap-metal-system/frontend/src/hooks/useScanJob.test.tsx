// @vitest-environment jsdom
//
// 🔴 **複合機の依頼の骨。入口は消えたが、骨は生きている。**
//
// 2026-09-20、大王の裁定で複合機の入口を全部消した
// （「不走复合机了，以后都走扫描仪……按钮放在那里没啥用，不要了」）。
// 依頼・輪詢・締切・中止・印刷結果の待ちという**仕組みは残してある** ——
// 将来 PC に読み取り機を付ける日に、骨から書き直さずに済むように。
//
// ⚠️ **残した骨には試験が要る。** これまでこの振る舞いは
// `IdDocumentDialog.render.test.tsx` が<b>弾窓の複合機の釦を押して</b>測っていたが、
// その釦が無くなったので、同じ断言を<b>フックへ直接</b>移した。
// 移さずに用例ごと消すと、残した骨は誰にも見られないまま腐る。
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { useScanJob } from './useScanJob';

const api = {
  createScanJob: vi.fn(),
  getScanJob: vi.fn(),
  cancelScanJob: vi.fn(),
};

vi.mock('../api/idDocuments', () => ({
  idDocumentApi: new Proxy({}, {
    get: (_t, k: string) => (...a: unknown[]) =>
      (api as Record<string, (...x: unknown[]) => unknown>)[k]?.(...a),
  }),
  idDocumentIntakeApi: new Proxy({}, { get: () => () => Promise.resolve({ data: {} }) }),
  scannerAgentApi: { status: () => Promise.resolve({ data: {} }) },
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  }),
}));

const CUSTOMER_ID = 7;

/** フックの状態を外から読むためだけの宿主 */
type Seen = ReturnType<typeof useScanJob>;
let seen: Seen | null = null;

function Harness({ customerId = CUSTOMER_ID as number | null }) {
  seen = useScanJob(customerId);
  return null;
}

function mount(customerId: number | null = CUSTOMER_ID) {
  return render(<Harness customerId={customerId} />);
}

async function tickBy(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function startScan(mode: 'SCAN_AND_COPY' | 'SCAN_ONLY' | 'COPY_ONLY' = 'SCAN_AND_COPY') {
  await act(async () => { await seen!.start('FRONT', mode); });
}

beforeEach(() => {
  seen = null;
  for (const fn of Object.values(api)) fn.mockReset();
  /* ⚠️ `cancel` は返り値に `.catch` を繋ぐので、既定で <b>Promise を返させる</b>。
     `mockReset()` のままだと undefined が返り、締切の用例が
     「取消が飛ばない」ではなく <b>TypeError</b> で落ちる（原因が見えない形）。 */
  api.cancelScanJob.mockResolvedValue({ data: {} });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-03T09:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/* ══════════════════ 輪詢の止まりかた ══════════════════ */

describe('輪詢の止まりかた', () => {
  /**
   * 止め忘れると、画面を閉じたあとも 1.5 秒ごとに要求が飛び続ける
   * （この画面は一日中開いている）。逆に早く止めると成功したスキャンを取りこぼす。
   */
  it('DONE まで見に行き、DONE で止まる', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 5, status: 'REQUESTED', printCopy: true } });
    api.getScanJob
      .mockResolvedValueOnce({ data: { id: 5, status: 'SCANNING', printCopy: true } })
      .mockResolvedValue({ data: { id: 5, status: 'DONE', printCopy: true, printed: true } });

    mount();
    await startScan();
    await tickBy(1500);
    expect(api.getScanJob).toHaveBeenCalledTimes(1);
    await tickBy(1500);
    expect(api.getScanJob).toHaveBeenCalledTimes(2);

    // 終わったあとは何度時計を進めても 1 回も増えない
    await tickBy(30_000);
    expect(api.getScanJob).toHaveBeenCalledTimes(2);
  });

  it('EXPIRED でも止まる（終端は 4 つとも止まる）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 6, status: 'REQUESTED' } });
    api.getScanJob.mockResolvedValue({ data: { id: 6, status: 'EXPIRED' } });

    mount();
    await startScan();
    await tickBy(1500);
    expect(api.getScanJob).toHaveBeenCalledTimes(1);
    expect(seen!.job?.status).toBe('EXPIRED');
    await tickBy(30_000);
    expect(api.getScanJob).toHaveBeenCalledTimes(1);
  });

  /**
   * 🔴 締切での取消は**1 回だけ**。輪詢の中から呼ぶので、抑えが無いと毎周飛ぶ。
   */
  it('🔴 200 秒の締切で諦め、取消を 1 回だけ送る', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 8, status: 'REQUESTED' } });
    api.getScanJob.mockResolvedValue({ data: { id: 8, status: 'REQUESTED' } });

    mount();
    await startScan();
    await tickBy(199_000);
    expect(api.cancelScanJob).not.toHaveBeenCalled();

    await tickBy(3_000);
    expect(api.cancelScanJob).toHaveBeenCalledTimes(1);
    expect(api.cancelScanJob).toHaveBeenCalledWith(CUSTOMER_ID, 8);
    expect(seen!.timedOut).toBe(true);

    // 締切のあとは輪詢も取消も繰り返さない
    const polls = api.getScanJob.mock.calls.length;
    await tickBy(60_000);
    expect(api.cancelScanJob).toHaveBeenCalledTimes(1);
    expect(api.getScanJob).toHaveBeenCalledTimes(polls);
  });

  it('🔴 画面が消えたら輪詢も止まる', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 9, status: 'REQUESTED' } });
    api.getScanJob.mockResolvedValue({ data: { id: 9, status: 'REQUESTED' } });

    const view = mount();
    await startScan();
    await tickBy(1500);
    expect(api.getScanJob).toHaveBeenCalledTimes(1);

    view.unmount();
    await tickBy(30_000);
    expect(api.getScanJob).toHaveBeenCalledTimes(1);
  });
});

/* ══════════════════ 印刷結果を待つ窓 ══════════════════ */

describe('印刷結果を待つ窓（永久に「印刷中」にしない）', () => {
  it('DONE から 40 秒を過ぎたら「分からない」側へ倒れる', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 21, status: 'REQUESTED', printCopy: true } });
    api.getScanJob.mockResolvedValue({ data: { id: 21, status: 'DONE', printCopy: true } });

    mount();
    await startScan();
    await tickBy(1500);
    expect(seen!.printWaitOver).toBe(false);

    await tickBy(45_000);
    expect(seen!.printWaitOver).toBe(true);
  });
});

/* ══════════════════ 代理が居ない（409）══════════════════ */

describe('代理が居ないとき（後端が 409）', () => {
  /**
   * 🔴 409（代理が居ない・複合機が ERROR）と、それ以外の失敗を**混ぜない**。
   * 原因が違えば打つ手も違う。
   */
  it('409 は offline、それ以外は startError。輪詢は始めない', async () => {
    api.createScanJob.mockRejectedValue({ response: { status: 409, data: { message: 'オフライン' } } });
    mount();
    await startScan();
    expect(seen!.offline).toBe(true);
    expect(seen!.startError).toBeNull();
    await tickBy(30_000);
    expect(api.getScanJob).not.toHaveBeenCalled();

    cleanup();
    api.createScanJob.mockRejectedValue({ response: { status: 500 } });
    mount();
    await startScan();
    expect(seen!.offline).toBe(false);
    expect(seen!.startError).not.toBeNull();
  });
});

/* ══════════════════ 依頼の口径（V76）══════════════════ */

describe('依頼は mode を名乗る（printCopy だけでは伝わらない）', () => {
  /**
   * 🔴 `COPY_ONLY` と `SCAN_AND_COPY` は `printCopy` では見分けられない。
   * まとめると「画像を残さないつもりで押したのに保存されていた」が静かに起こる
   * —— V76 がこのために入った。
   */
  it.each([
    ['SCAN_AND_COPY'],
    ['SCAN_ONLY'],
    ['COPY_ONLY'],
  ] as const)('%s はそのまま後端へ渡る', async (mode) => {
    api.createScanJob.mockResolvedValue({ data: { id: 1, status: 'REQUESTED' } });
    mount();
    await startScan(mode);
    expect(api.createScanJob).toHaveBeenCalledWith(CUSTOMER_ID, { side: 'FRONT', mode });
  });
});

/* ══════════════════ 客が変わったら前の依頼は自分の物ではない ══════════════════ */

describe('客が変わったら捨てる', () => {
  /**
   * 伝票画面は車号を打つたびに客が変わる。前の客の依頼を引きずると、
   * 別人の証件が今の伝票の客へ紐付く。
   */
  it('customerId が変わると状態が消える', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 30, status: 'REQUESTED' } });
    api.getScanJob.mockResolvedValue({ data: { id: 30, status: 'REQUESTED' } });

    const view = mount(CUSTOMER_ID);
    await startScan();
    expect(seen!.job?.id).toBe(30);

    await act(async () => { view.rerender(<Harness customerId={99} />); });
    expect(seen!.job).toBeNull();
  });

  it('顧客が決まっていなければ依頼を立てない', async () => {
    mount(null);
    await startScan();
    expect(api.createScanJob).not.toHaveBeenCalled();
  });
});

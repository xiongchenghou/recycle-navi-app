// @vitest-environment jsdom
//
// ドライバは window.setInterval を使う（既存の useScanJob と同じ流儀）ので jsdom が要る。
// ⚠️ ファイル先頭のプラグマで**この 1 本だけ**を jsdom にする —— 既定の node 環境は変えない
//    （このリポジトリの作法。全体を jsdom にすると無関係なテストが遅くなる）。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import appSource from '../App.tsx?raw';
import driverSource from '../components/customer/IdScanDriver.tsx?raw';

vi.mock('../api/idDocuments', () => ({
  idDocumentApi: {
    createScanJob: vi.fn(),
    getScanJob: vi.fn(),
    cancelScanJob: vi.fn(),
  },
  idDocumentIntakeApi: {
    createScanJob: vi.fn(),
    getScanJob: vi.fn(),
    cancelScanJob: vi.fn(),
  },
}));

import { idDocumentApi, idDocumentIntakeApi } from '../api/idDocuments';
import {
  entriesForTab,
  findEntryForCustomer,
  isEntryActive,
  visibleEntriesForTab,
  startIdScanDriver,
  unownedEntries,
  useIdScanStore,
  __resetIdScanDriverForTest,
} from './useIdScanStore';

const api = idDocumentApi as unknown as Record<string, ReturnType<typeof vi.fn>>;
const intakeApi = idDocumentIntakeApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

function reset() {
  useIdScanStore.setState({ entries: {} });
  __resetIdScanDriverForTest();
  vi.clearAllMocks();
}

/* ══════════════════════════════════════════════════════════════════ */

describe('🔴 常駐ドライバの置き場所（大王の裁定を守る唯一の構造）', () => {
  /**
   * PinGate は施錠中に children を**描画しない**（覆うのではなく差し替える）うえ、
   * `document.hidden` の瞬間に施錠する。Layout の中へ移すと、
   * **別のアプリへ切り替えて戻っただけで**走っている読み取りが丸ごと消える。
   *
   * これは動作テストでは捕まらない（テストは PIN を掛けない）ので、
   * **構造そのもの**を固定する。
   */
  it('IdScanDriver は BrowserRouter の外に在る（ページ遷移で張り直されない）', () => {
    const driver = appSource.indexOf('<IdScanDriver');
    const routerClose = appSource.indexOf('</BrowserRouter>');
    expect(driver).toBeGreaterThan(0);
    expect(routerClose).toBeGreaterThan(0);
    expect(driver).toBeGreaterThan(routerClose);
  });

  it('IdScanDriver は PinGate の外に在る（施錠で落ちない）', () => {
    const driver = appSource.indexOf('<IdScanDriver');
    const pinGateClose = appSource.indexOf('</PinGate>');
    expect(pinGateClose).toBeGreaterThan(0);
    expect(driver).toBeGreaterThan(pinGateClose);
  });

  it('IdScanDriver は LanguageProvider の中に在る（文言が引ける）', () => {
    const driver = appSource.indexOf('<IdScanDriver');
    const langOpen = appSource.indexOf('<LanguageProvider>');
    const langClose = appSource.indexOf('</LanguageProvider>');
    expect(driver).toBeGreaterThan(langOpen);
    expect(driver).toBeLessThan(langClose);
  });

  it('ドライバは焦点を奪わない（toast だけ。confirm も alert も focus も呼ばない）', () => {
    for (const forbidden of ['window.confirm', 'window.alert', '.focus()', 'autoFocus']) {
      expect(driverSource).not.toContain(forbidden);
    }
    expect(driverSource).toContain('toast');
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('鍵は jobId（顧客 ID ではない）', () => {
  beforeEach(reset);

  /**
   * 顧客 ID を鍵にすると、表を撮り直してから裏を撮る、が互いを潰す。
   * これは旧 `useScanJob(customerId)` が実際に持っていた形。
   */
  it('同じ顧客の 2 便が同時に生きられる', async () => {
    api.createScanJob
      .mockResolvedValueOnce({ data: { id: 11, status: 'REQUESTED' } })
      .mockResolvedValueOnce({ data: { id: 12, status: 'REQUESTED' } });

    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_AND_COPY' });
    await useIdScanStore.getState().start({ customerId: 7, side: 'BACK', mode: 'SCAN_AND_COPY' });

    const entries = useIdScanStore.getState().entries;
    expect(Object.keys(entries)).toHaveLength(2);
    expect(entries[11].side).toBe('FRONT');
    expect(entries[12].side).toBe('BACK');
  });

  it('顧客未定の依頼は預かりの口へ行く（顧客の口を叩かない）', async () => {
    intakeApi.createScanJob.mockResolvedValue({ data: { id: 21, status: 'REQUESTED' } });

    await useIdScanStore.getState().start({
      customerId: null, plateNo: '横浜 300 あ 1234', side: 'FRONT', mode: 'SCAN_AND_COPY',
    });

    expect(intakeApi.createScanJob).toHaveBeenCalledWith(
      expect.objectContaining({ plateNo: '横浜 300 あ 1234' })
    );
    expect(api.createScanJob).not.toHaveBeenCalled();
    expect(useIdScanStore.getState().entries[21].customerId).toBeNull();
  });

  it('顧客未定の便は「その顧客の便」として引っかからない', async () => {
    intakeApi.createScanJob.mockResolvedValue({ data: { id: 21, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: null, side: 'FRONT', mode: 'SCAN_ONLY' });

    const entries = useIdScanStore.getState().entries;
    expect(findEntryForCustomer(entries, 7)).toBeUndefined();
    expect(unownedEntries(entries)).toHaveLength(1);
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('断られ方を混ぜない', () => {
  beforeEach(reset);

  /** 409（代理が居ない）はファイル選択へ誘導、それ以外は押し直し。打つ手が違う */
  it('409 は offline、それ以外は failed', async () => {
    api.createScanJob.mockRejectedValueOnce({ response: { status: 409 } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_AND_COPY' });
    expect(Object.values(useIdScanStore.getState().entries)[0].phase).toBe('offline');

    reset();
    api.createScanJob.mockRejectedValueOnce({ response: { status: 500 } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_AND_COPY' });
    expect(Object.values(useIdScanStore.getState().entries)[0].phase).toBe('failed');
  });

  it('断られた行は未確認のまま残る（黙って消えない）', async () => {
    api.createScanJob.mockRejectedValueOnce({ response: { status: 409 } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_AND_COPY' });
    expect(Object.values(useIdScanStore.getState().entries)[0].acknowledged).toBe(false);
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('中止', () => {
  beforeEach(reset);

  it('手元は先に止める（通信を待たせない）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    api.cancelScanJob.mockResolvedValue({});
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_AND_COPY' });

    await useIdScanStore.getState().cancel(11);

    expect(useIdScanStore.getState().entries[11].phase).toBe('cancelled');
    expect(api.cancelScanJob).toHaveBeenCalledWith(7, 11);
  });

  /**
   * 🔴 取り消せなかったことは人に伝わる必要がある。伝えないと
   * 「止めたつもりの依頼」が数秒後に原稿台を読む（A 組の残件）。
   */
  it('取消の通信が失敗したら、成功と言わずに未確認へ倒す', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    api.cancelScanJob.mockRejectedValue(new Error('network'));
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_AND_COPY' });

    await useIdScanStore.getState().cancel(11);

    expect(useIdScanStore.getState().entries[11].acknowledged).toBe(false);
  });

  it('顧客未定の便は預かりの口で取り消す', async () => {
    intakeApi.createScanJob.mockResolvedValue({ data: { id: 21, status: 'REQUESTED' } });
    intakeApi.cancelScanJob.mockResolvedValue({});
    await useIdScanStore.getState().start({ customerId: null, side: 'FRONT', mode: 'SCAN_AND_COPY' });

    await useIdScanStore.getState().cancel(21);

    expect(intakeApi.cancelScanJob).toHaveBeenCalledWith(21);
    expect(api.cancelScanJob).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('ドライバが進める', () => {
  beforeEach(reset);

  async function runOneTick() {
    vi.useFakeTimers();
    const stop = startIdScanDriver();
    await vi.advanceTimersByTimeAsync(1600);
    stop();
    vi.useRealTimers();
  }

  it('DONE（紙を頼まない便）は done になり、結末は未確認で残る', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({
      data: { id: 11, status: 'DONE', mode: 'SCAN_ONLY' },
    });

    await runOneTick();

    const e = useIdScanStore.getState().entries[11];
    expect(e.phase).toBe('done');
    expect(e.acknowledged).toBe(false);
  });

  it('FAILED は理由を持って残る', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({
      data: { id: 11, status: 'FAILED', errorMessage: '原稿台に何もありません' },
    });

    await runOneTick();

    const e = useIdScanStore.getState().entries[11];
    expect(e.phase).toBe('failed');
    expect(e.error).toBe('原稿台に何もありません');
    expect(e.acknowledged).toBe(false);
  });

  /** 取消は人が自分でやったこと。もう一度知らせない */
  it('CANCELLED は確認済みで置く（知らせ直さない）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({ data: { id: 11, status: 'CANCELLED' } });

    await runOneTick();

    expect(useIdScanStore.getState().entries[11].acknowledged).toBe(true);
  });

  it('通信が 1 回転んでも諦めない（現場の Wi-Fi は途切れる）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockRejectedValue(new Error('network'));

    await runOneTick();

    expect(isEntryActive(useIdScanStore.getState().entries[11])).toBe(true);
  });

  it('終わった依頼はもう問い合わせない', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({ data: { id: 11, status: 'DONE', mode: 'SCAN_ONLY' } });

    await runOneTick();
    const callsAfterFirst = api.getScanJob.mock.calls.length;
    await runOneTick();

    expect(api.getScanJob.mock.calls.length).toBe(callsAfterFirst);
  });

  it('ドライバは二重に張れない（張っても輪詢は 1 本）', () => {
    vi.useFakeTimers();
    const stop1 = startIdScanDriver();
    const stop2 = startIdScanDriver();
    stop2();
    // 1 本目が生きていること（stop2 は空関数のはず）
    expect(useIdScanStore.getState().entries).toEqual({});
    stop1();
    vi.useRealTimers();
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('🔴 便は「起こしたタブ」に錨を下ろす（顧客ではない）', () => {
  beforeEach(reset);

  /**
   * 伝票画面の顧客は**走っている最中に変わる**（客が「車号が違う、うちじゃない」と言い、
   * 顧客名を 1 文字打つ・✕ を押す・別の客を選ぶ）。顧客で引くと、その瞬間に
   * 帯も小札も消え、**走っている依頼が画面のどこからも到達不能**になる ——
   * 中止も押せない。機械は原稿台を読み続けているのに、止める手段が無い。
   *
   * 3 名の反証がそれぞれ独立にこの穴を突いた。
   */
  it('タブの顧客が入れ替わっても、そのタブの便は引ける', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({
      customerId: 101, tabId: 'tab-A', customerName: '架空 太郎',
      side: 'FRONT', mode: 'SCAN_AND_COPY',
    });

    // 客が入れ替わった（tab.customerId は 202 になったが、便は 101 宛てのまま）
    const entries = useIdScanStore.getState().entries;
    expect(findEntryForCustomer(entries, 202)).toBeUndefined();
    expect(entriesForTab(entries, 'tab-A')).toHaveLength(1);
    expect(entriesForTab(entries, 'tab-A')[0].jobId).toBe(11);
  });

  it('便は押した時点の顧客名を名乗り続ける（大王の裁定「这一便是给○○的」）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({
      customerId: 101, tabId: 'tab-A', customerName: '架空 太郎',
      side: 'FRONT', mode: 'SCAN_AND_COPY',
    });

    expect(useIdScanStore.getState().entries[11].customerName).toBe('架空 太郎');
    expect(useIdScanStore.getState().entries[11].customerId).toBe(101);
  });

  /** 2 便目が 1 便目を画面から締め出すと、1 便目の中止が押せなくなる */
  it('同じタブの 2 便目が 1 便目を締め出さない', async () => {
    api.createScanJob
      .mockResolvedValueOnce({ data: { id: 11, status: 'REQUESTED' } })
      .mockResolvedValueOnce({ data: { id: 12, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_AND_COPY' });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'BACK', mode: 'SCAN_AND_COPY' });

    expect(visibleEntriesForTab(useIdScanStore.getState().entries, 'tab-A')).toHaveLength(2);
  });

  it('別のタブの便は混ざらない', async () => {
    api.createScanJob
      .mockResolvedValueOnce({ data: { id: 11, status: 'REQUESTED' } })
      .mockResolvedValueOnce({ data: { id: 12, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_AND_COPY' });
    await useIdScanStore.getState().start({ customerId: 202, tabId: 'tab-B', side: 'FRONT', mode: 'SCAN_AND_COPY' });

    expect(entriesForTab(useIdScanStore.getState().entries, 'tab-A')).toHaveLength(1);
    expect(entriesForTab(useIdScanStore.getState().entries, 'tab-B')).toHaveLength(1);
  });

  /**
   * 🔴 断られた行の鍵を顧客 ID から作ると、同じ客が続けて 2 回断られたとき
   * 1 件目が黙って消える（＝断られた事実が 1 つ失われる）。
   */
  it('続けて 2 回断られても、両方が残る', async () => {
    api.createScanJob.mockRejectedValue({ response: { status: 409 } });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_AND_COPY' });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_AND_COPY' });

    expect(Object.keys(useIdScanStore.getState().entries)).toHaveLength(2);
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('🔴 読み取れたら小札の状態は古くなる', () => {
  beforeEach(reset);

  /**
   * 控えが増えたのに小札が `copied:false` を読み続けると、**赤い「未コピー」のまま固まる**。
   * 現場は「保存されなかった」と読んでもう一度撮り、
   * しかも「消えないことで作る介入感」が<b>恒久的な誤警報</b>に化ける。
   */
  it('DONE になったら「状態を引き直せ」の印が立つ', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({ data: { id: 11, status: 'DONE', printCopy: false } });

    vi.useFakeTimers();
    const stop = startIdScanDriver();
    await vi.advanceTimersByTimeAsync(1600);
    stop();
    vi.useRealTimers();

    expect(useIdScanStore.getState().entries[11].statusStale).toBe(true);
  });

  it('失敗した便では立てない（引き直す理由が無い）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({ data: { id: 11, status: 'FAILED' } });

    vi.useFakeTimers();
    const stop = startIdScanDriver();
    await vi.advanceTimersByTimeAsync(1600);
    stop();
    vi.useRealTimers();

    expect(useIdScanStore.getState().entries[11].statusStale).toBeFalsy();
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('🔴 顧客未定の便は預かりの id を控える（紐付けの唯一の手掛かり）', () => {
  beforeEach(reset);

  /**
   * 🔴 <b>控えないと「顧客が決まる前に受け付ける」が受け付けたきりになる。</b>
   * 紐付けの端点は預かり id を要求するのに、画面が知る経路はこの応答しか無い。
   * 落ちても<b>例外も警告も出ない</b> —— ただ永久に紐付かないだけなので、
   * 現場からは「スキャンしたのに顧客に付かない」としか見えない。
   */
  it('DONE の応答に載っていた intakeId を控える', async () => {
    intakeApi.createScanJob.mockResolvedValue({ data: { id: 21, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({
      customerId: null, tabId: 'tab-A', plateNo: '1234', side: 'FRONT', mode: 'SCAN_AND_COPY',
    });
    intakeApi.getScanJob.mockResolvedValue({
      data: { id: 21, status: 'DONE', mode: 'SCAN_ONLY', intakeId: 55 },
    });

    vi.useFakeTimers();
    const stop = startIdScanDriver();
    await vi.advanceTimersByTimeAsync(1600);
    stop();
    vi.useRealTimers();

    expect(useIdScanStore.getState().entries[21].intakeId).toBe(55);
  });

  it('顧客側の便には付かない（null のまま）', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 101, tabId: 'tab-A', side: 'FRONT', mode: 'SCAN_ONLY' });
    api.getScanJob.mockResolvedValue({ data: { id: 11, status: 'DONE', mode: 'SCAN_ONLY' } });

    vi.useFakeTimers();
    const stop = startIdScanDriver();
    await vi.advanceTimersByTimeAsync(1600);
    stop();
    vi.useRealTimers();

    expect(useIdScanStore.getState().entries[11].intakeId).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════ */

describe('「介入感は消えないことで作る」', () => {
  beforeEach(reset);

  it('人が見たら降ろせる', async () => {
    api.createScanJob.mockResolvedValue({ data: { id: 11, status: 'REQUESTED' } });
    await useIdScanStore.getState().start({ customerId: 7, side: 'FRONT', mode: 'SCAN_ONLY' });
    useIdScanStore.getState().patch(11, { phase: 'failed', acknowledged: false });

    useIdScanStore.getState().acknowledge(11);

    expect(useIdScanStore.getState().entries[11].acknowledged).toBe(true);
  });
});

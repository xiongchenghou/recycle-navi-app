// @vitest-environment jsdom
//
// 🔴 **身分証まわりで人ができることの棚卸し。**
//
// 第 2 便 2-B は弾窓を非モーダルへ作り直し、入口を「一键 + ▾」へ畳む。
// **畳むのであって削るのではない** —— このリポジトリは一度
// 「幅を稼ぐためにクリアボタンを廃止し、大王の使っていた機能を 4 欄から奪った」
// ことがある（`utils/slipItemColumns.ts` の節）。
//
// だからこのファイルは**レイアウトを固定しない**。「その操作へ到達できるか」だけを見る。
// ▾ の中に入っても、別の面へ移っても、到達できれば緑。**消えたときだけ赤。**
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const api = {
  getStatus: vi.fn(),
  mark: vi.fn(),
  putSide: vi.fn(),
  getSideImage: vi.fn(),
  deleteSide: vi.fn(),
  getOcr: vi.fn(),
  applyOcr: vi.fn(),
  markOcrReviewed: vi.fn(),
  attachIntake: vi.fn(),
  createScanJob: vi.fn(),
  getScanJob: vi.fn(),
  cancelScanJob: vi.fn(),
};
const agentStatus = vi.fn();
const compressImageMock = vi.fn();

vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: new Proxy({}, {
    get: (_t, k: string) => (...a: unknown[]) => (api as Record<string, (...x: unknown[]) => unknown>)[k]?.(...a),
  }),
  idDocumentIntakeApi: new Proxy({}, {
    get: () => (...a: unknown[]) => Promise.resolve({ data: { id: 1, status: 'REQUESTED' }, args: a }),
  }),
  scannerAgentApi: { status: (...a: unknown[]) => agentStatus(...a) },
}));
vi.mock('../../utils/imageCompress', () => ({
  compressImage: (...a: unknown[]) => compressImageMock(...a),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  }),
}));

import IdScanLauncher from './IdScanLauncher';
import OcrApplyPanel from './OcrApplyPanel';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { resolveIdDocumentActions, resolveIdDocumentBadge, resolveIdDocumentEntryMenu, type IdDocumentAction } from '../../utils/idDocument';

const CUSTOMER_ID = 7;
const CUSTOMER_NAME = '架空 太郎';
const NO_COPY = { copied: false, sides: [] };

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  vi.useRealTimers();
  useLayoutStore.setState({ locale: 'ja-JP' });
  for (const fn of Object.values(api)) fn.mockReset();
  agentStatus.mockReset();
  compressImageMock.mockReset();
  api.getStatus.mockResolvedValue({ data: NO_COPY });
  api.mark.mockResolvedValue({ data: undefined });
  api.putSide.mockResolvedValue({ data: undefined });
  api.applyOcr.mockResolvedValue({ data: undefined });
  api.cancelScanJob.mockResolvedValue({ data: undefined });
  agentStatus.mockResolvedValue({ data: { online: true } });
  compressImageMock.mockResolvedValue('data:image/jpeg;base64,QUJD');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function click(el: HTMLElement) {
  await act(async () => { fireEvent.click(el); });
}

/**
 * その文言の操作へ**到達できるか**。
 *
 * <p>そのまま見えていれば良し。見えていなければ「もっと見る」系の開閉
 * （▾ / その他 / もっと）を 1 つずつ押してから、もう一度探す。
 * <b>入口を畳むのは許すが、消すのは許さない</b>ための書き方。</p>
 */
async function reachable(text: string | RegExp): Promise<boolean> {
  if (screen.queryAllByText(text).length > 0) return true;
  const openers = screen
    .queryAllByRole('button')
    .filter((b) => /▾|▼|その他|もっと|他の|more/i.test(b.textContent || '')
      || b.getAttribute('aria-haspopup') != null
      || b.getAttribute('aria-expanded') != null);
  for (const opener of openers) {
    await click(opener);
    if (screen.queryAllByText(text).length > 0) return true;
  }
  return false;
}

/* ══════════════════════════════════════════════════════════════════
   ① 棚卸し —— 何が残り、何が裁定で消えたか
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 <b>2026-09-20、大王の裁定で複合機の線ごと消えた。</b>
 *
 * <p>原文:「不用这个功能了，不走复合机了，以后都走扫描仪，不搞这么多功能在一起，
 * 管理起来太复杂了、而且本身 fancy 好用的话，复合机很少用，按钮放在那里没啥用，不要了」。</p>
 *
 * <p><b>このファイルの役目は変わっていない</b> —— 「畳んでもよいが、消してはいけない」を
 * 守るための棚卸しである。<b>裁定で消えた物は、消えたことを書く</b>。
 * 黙って用例を削ると、次に誰かが「なぜ無いのか」を調べ直すことになり、
 * 悪くすると<b>良かれと思って戻す</b>。</p>
 *
 * <p>【実測 2026-09-20・本番】代理の心跳は 1 行だけで
 * `home-brother-test` / `Brother MFC-J5630CDW` / `scanner_status=ERROR` /
 * `last_seen_at=2026-09-04`（poll_count 16,381）—— <b>大王の自宅の機械で 2 日試し、
 * 16 日前から音信不通</b>。事務所の複合機は一度も設置されていない。
 * スキャン依頼 16 件は<b>失敗 9 / 取消 4 / 成功 3</b>、全部 09-03〜04 の 2 日間。
 * 一方カウンター（iPad）経由の預かりは 8 件で、<b>いま増えているのはそちら</b>。</p>
 */
describe('① 入口の棚卸し（2026-10-06: markOnly と、それだけを載せていた弾窓を拿掉）', () => {
  /**
   * 🔴 大王 2026-10-06（Q-20261006-04）「一直很讨厌・直接拿掉」。
   * 「本人確認 未取得」の赤い小札と、その唯一の出口だった「コピー済にする（紙のみ）」（markOnly）を消した。
   * markOnly は複写機の時代の空壳（画像を残さず、打印・伝票・台帳・本人確認書のどれも読まない印）で、
   * 毎回証件を読ませる運用（iPad）とも矛盾していた。DB の `id_document_copied_at` と旧データ・
   * 後端の `POST …/mark` は触らない（一键で戻せる）。
   *
   * <p>markOnly は弾窓（`IdDocumentDialog`）の「actions 段」の<b>唯一の中身</b>だったので、
   * 弾窓ごと削除し、それを開く釦（顧客詳細の小札・免許証タブの「登録する」・顧客管理の「登録」）も外した。
   * 空の弾窓＝出口の無い画面になるため。</p>
   */
  it('markOnly という入口は存在しない', () => {
    const online = resolveIdDocumentActions({ availability: 'online' });
    expect(online).toEqual([]);
    for (const input of [{ needsReview: true }, { hasImages: true }, { needsReview: true, hasImages: true }]) {
      const keys = resolveIdDocumentActions({ availability: 'online', ...input }).map((a) => a.key as string);
      expect(keys).not.toContain('markOnly');
    }
    // 陽性対照: 残っている入口（確認・見る）は在る
    expect(resolveIdDocumentActions({ availability: 'online', needsReview: true }).map((a) => a.key)).toEqual(['review']);
    expect(resolveIdDocumentActions({ availability: 'online', hasImages: true }).map((a) => a.key)).toEqual(['view']);
  });

  it('「未取得」と言う小札は出ない（赤も法人の名刺の灰も）。確認待ち・済・読み取り中は出る', () => {
    const base = { customerId: 7, loading: false };
    expect(resolveIdDocumentBadge({ ...base, status: { copied: false, sides: [] } })).toEqual({ kind: 'hidden' });
    expect(resolveIdDocumentBadge({ ...base, status: { copied: false, sides: [] }, customerKind: 'CORPORATE' })).toEqual({ kind: 'hidden' });
    expect(resolveIdDocumentBadge({ ...base, status: { copied: true, copiedAt: '2026-09-03T09:00:00', sides: [] } }).kind).toBe('copied');
    expect(resolveIdDocumentBadge({ ...base, status: null, scanning: true }).kind).toBe('scanning');
  });

  it('弾窓（IdDocumentDialog）と、それを開く入口はソースに残っていない', async () => {
    expect(Object.keys(import.meta.glob('./IdDocumentDialog.tsx'))).toEqual([]);
    for (const [name, load] of Object.entries({
      CustomerDetailModal: () => import('../CustomerDetailModal?raw'),
      CustomerManagement: () => import('../../pages/CustomerManagement?raw'),
      SlipForm: () => import('../SlipForm?raw'),
      IdDocumentPanelOpen: () => import('./IdDocumentPanel?raw'),
    })) {
      const src = (await load()).default as string;
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      expect(code, `${name} が弾窓を参照している`).not.toContain('IdDocumentDialog');
      expect(code, `${name} が markOnly を参照している`).not.toContain('markOnly');
    }
    const panel = (await import('./IdDocumentPanel?raw')).default as string;
    expect(panel).not.toContain("t('idDoc.modal.open')");
  });
});

/* ══════════════════════════════════════════════════════════════════
   ② 行き止まりを作っていないか（消した便がいちばん壊しやすい所）
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 「拦住一个人，就得告诉他接下来怎么办」。消したのは<b>空の出口</b>だけで、
 * 実際に使われる 2 つの出口 —— 確認待ちの OCR を見る／証件の画像を見る —— は小札から押せる。
 */
describe('🔴 行き止まりは生まれていない', () => {
  it('確認待ちの日は一键が「読み取った内容を確認」', () => {
    const menu = resolveIdDocumentEntryMenu({ availability: 'online', needsReview: true });
    expect(menu.primary?.key).toBe('review');
    expect(menu.overflow).toEqual([]);
  });

  it('画像が在る日は一键が「証明書を見る」', () => {
    expect(resolveIdDocumentEntryMenu({ availability: 'online', hasImages: true }).primary?.key).toBe('view');
  });

  it('入口が 0 件の日（画像も確認待ちも無い）でも落ちず、primary は null', () => {
    const menu = resolveIdDocumentEntryMenu({ availability: 'online' });
    expect(menu.primary).toBeNull();
    expect(menu.overflow).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════
   ③ 消した能力の記録（戻すときはここを読む）
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 <b>用例を消す代わりに、消えた能力を 1 か所へ書き残す。</b>
 *
 * <p>以下は<b>仕組みとしては生きている</b>（依頼・輪詢・印刷・中止の骨は
 * `useScanJob` / `useIdScanStore` にそのまま在る）が、
 * <b>操作員から到達する道が 1 本も無い</b>。将来 PC に読み取り機を付ける日には、
 * 入口を戻すだけで下の 4 つが一緒に戻る。</p>
 *
 * <ul>
 *   <li><b>複合機の 3 通り</b>（SCAN_AND_COPY / SCAN_ONLY / COPY_ONLY）—— 裁定 2026-09-20</li>
 *   <li><b>ファイルを選ぶ</b> —— 裁定 2026-09-18。最後に残っていた「失敗の帯から選ぶ」も到達不能に</li>
 *   <li><b>依頼の中止</b> —— 立てられる依頼が無いので押す場面が無い</li>
 *   <li><b>スキャン直後の読み取り結果の面</b> —— 依頼を経由しないと入れない。
 *       ただし<b>読み取り結果を扱う能力そのものは生きている</b>（④ を見よ）</li>
 * </ul>
 */
describe('③ 消した能力の記録', () => {
  it('骨は残っている（入口だけを外したことの証明）', async () => {
    // ソースに仕組みが在ることを見る —— 「消した」と「使わせない」を混同しないため
    const hookSrc = await import('../../hooks/useScanJob?raw').then((m) => m.default as string);
    expect(hookSrc).toContain('createScanJob');
    expect(hookSrc).toContain('cancelScanJob');
  });
});

/* ══════════════════════════════════════════════════════════════════
   ④ 読み取り結果の扱い —— 能力は生きている（置き場が変わった）
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 スキャン依頼を経由する道は消えたが、<b>読み取り結果を顧客へ入れる／入れずに抜ける</b>
 * という能力は生きている。いま使われているのはカウンター（iPad）由来の預かりで、
 * その面は `OcrApplyPanel` が担い、`SlipForm` と `ProfileGapPanel` から開かれる。
 *
 * <p>⚠️ だからここは<b>弾窓ではなく `OcrApplyPanel` を直接立てて</b>数える ——
 * 消えた道から測ると「能力が無くなった」と誤診する。</p>
 */
describe('④ 読み取り結果（置き場は OcrApplyPanel へ移った）', () => {
  /**
   * ⚠️ 読み取りの取得は <b>`setInterval` の 1 周目</b>で起きる。
   * `settle()` だけで数えると「能力が無い」ではなく「<b>まだ取りに行っていない</b>」を
   * 測ってしまう —— 前の版で実際にそう書いて誤診した用例が在る。
   */
  async function mountOcr() {
    api.getOcr.mockResolvedValue({
      data: {
        ocrStatus: 'DONE',
        fields: { name: '架空 花子', address: '架空県架空市サンプル9-9-9' },
      },
    });
    vi.useFakeTimers();
    const view = render(
      <OcrApplyPanel
        customerId={CUSTOMER_ID}
        side="FRONT"
        customerName={CUSTOMER_NAME}
        current={{ address: null, birthDate: null, docNo: null }}
        /* ⚠️ <b>`Date.now()` を渡す。</b>この面は「待ち始めてから `OCR_WINDOW_MS` 以内か」で
           取りに行くかを決めるので、`1`（1970 年）を渡すと<b>1 度も取りに行かず</b>
           「読み取り中…」のまま止まる —— 当窓が最初それで 0 件と誤診した。 */
        startedAt={Date.now()}
        onApplied={() => {}}
        onFinished={() => {}}
      />
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    vi.useRealTimers();
    return view;
  }

  it('読み取れた項目を控えへ入れられる', async () => {
    await mountOcr();
    expect(await reachable(/証明書の控えへ残す|反映/)).toBe(true);
  });

  it('入れずに抜けられる', async () => {
    await mountOcr();
    expect(await reachable(/残さない|閉じる|変更不要/)).toBe(true);
  });

  /** 🔴 その面が<b>生きた画面から開かれている</b>こと。孤児の部品を数えても意味が無い */
  it('🔴 生きた画面から開かれている（孤児ではない）', async () => {
    const slip = await import('../SlipForm?raw').then((m) => m.default as string);
    const gaps = await import('./ProfileGapPanel?raw').then((m) => m.default as string);
    expect(slip).toContain('OcrApplyPanel');
    expect(gaps).toContain('markOcrReviewed');
  });
});

/* ══════════════════════════════════════════════════════════════════
   ⑤ 伝票画面の一键 —— 残った入口が押せる
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 かつてここは「4 つの入口が 1 つも欠けていない」を見ていた。
 * <b>3 つは裁定で消えた</b>ので、残る 1 つ（＋確認）が押せることと、
 * <b>消えた 3 つが ▾ に戻っていないこと</b>を見る。
 */
describe('⑤ 伝票画面の一键', () => {
  function setViewport(width: number) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: width < 768,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
  }

  function mountLauncher(opts: { state: Parameters<typeof IdScanLauncher>[0]['state']; needsReview?: boolean; hasImages?: boolean }) {
    const onAction = vi.fn<(a: IdDocumentAction) => void>();
    render(
      <IdScanLauncher
        state={opts.state}
        availability="online"
        needsReview={opts.needsReview}
        hasImages={opts.hasImages}
        onAction={onAction}
      />
    );
    return onAction;
  }

  it('🔴 PC・確認待ち: 小札を押すと「確認」が始まる。▾ は出ない（畳む先が無い）', async () => {
    setViewport(1280);
    cleanup();
    const onAction = mountLauncher({ state: { kind: 'unconfirmed' }, needsReview: true });
    expect(screen.queryByTestId('id-scan-more')).toBeNull();
    await click(screen.getByText('本人確認 要確認'));
    expect(String(onAction.mock.calls[0]?.[0].key)).toBe('review');
  });

  it('🔴 PC・確認待ち＋画像あり: 一键は確認、「証明書を見る」は ▾ に在る。コピー済にするは無い', async () => {
    setViewport(1280);
    cleanup();
    mountLauncher({ state: { kind: 'unconfirmed' }, needsReview: true, hasImages: true });
    await click(screen.getByTestId('id-scan-more'));
    const labels = screen.queryAllByRole('menuitem').map((el) => el.textContent ?? '');
    expect(labels.some((l) => l.includes('証明書を見る'))).toBe(true);
    for (const gone of ['コピー済にする', '複合機', 'スキャンだけ', 'コピーだけ']) {
      expect(labels.some((l) => l.includes(gone)), gone).toBe(false);
    }
  });

  it('🔴 済（画像なし）: 入口が無いので押せる釦にしない（tab 順へ何も起きない物を置かない）', () => {
    setViewport(1280);
    cleanup();
    mountLauncher({ state: { kind: 'copied', dateText: '09/03' } });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText(/本人確認 ✓/)).toBeTruthy();
  });

  it('🔴 手機: 確認待ちなら一覧が開き、押すと確認が始まる', async () => {
    setViewport(375);
    cleanup();
    const onAction = mountLauncher({ state: { kind: 'unconfirmed' }, needsReview: true });
    await click(screen.getByText('本人確認 要確認'));
    const items = screen.queryAllByRole('menuitem');
    expect(items.length, '手機の一覧が空。断言が空転している').toBe(1);
    await click(items[0]!);
    expect(String(onAction.mock.calls[0]?.[0].key)).toBe('review');
    setViewport(1280);
  });
});

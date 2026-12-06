import { create } from 'zustand';
import {
  idDocumentApi,
  idDocumentIntakeApi,
  type DocumentSide,
  type ScanJob,
  type ScanJobMode,
} from '../api/idDocuments';
import { getApiErrorMessage } from '../api/client';
import { tNow } from '../utils/tNow';
import {
  isScanJobTerminal,
  scanJobPrintsCopy,
  scanJobTimedOut,
  type IdScanPhase,
} from '../utils/idDocument';

/**
 * 走っているスキャンの帳簿（第 2 便 2-B）。
 *
 * <h2>なぜ画面から出したのか</h2>
 *
 * <p>大王の裁定 2026-09-04:「扫描这件事一定要做成异步处理，不耽误此时订单上的任何操作，
 * 也不耽误标签间的跳转，更不能打乱可打断任何标签的操作」。</p>
 *
 * <p>これまで読み取りの面倒は `useScanJob(customerId)` が見ていた。フックなので
 * <b>コンポーネントの寿命しか生きられない</b>うえ、実物には次の一節が在った:</p>
 *
 * <pre>// 客が変われば前の依頼は自分のものではない（伝票画面は車号を打つたびに客が変わる）
 * useEffect(() =&gt; { reset(); }, [customerId, reset]);</pre>
 *
 * <p>つまり<b>車号を打ち替えるたびに、走っている読み取りが「取り消し」ではなく「忘却」されていた</b>。
 * 依頼は後端で生き続け、代理は原稿台を読み、画像はどこかへ保存されるのに、
 * 画面はもうそれを見ていない。</p>
 *
 * <h2>鍵は jobId。顧客 ID ではない</h2>
 *
 * <p>顧客 ID を鍵にすると<b>同じ客の 2 便が互いを潰す</b>（表を撮り直してから裏を撮る、が実際に起きる）。
 * さらに V77 以降は<b>顧客が決まっていない依頼</b>が在るので、顧客 ID は鍵として存在しないことがある。</p>
 *
 * <h2>永続化しない</h2>
 *
 * <p>再読込したらこの帳簿は空になる。<b>意図的</b>——依頼は後端で 3 分で失効するので、
 * 復元した jobId は「もう誰も結末を引き取れない依頼」を指しうる。
 * 生き返らせるより、押し直してもらうほうが安全（押し直しは後端が前の依頼を取り消す）。</p>
 */

/** 1 件の読み取りの現在地。<b>この store が持つ唯一の状態</b> */
export interface IdScanEntry {
  jobId: number;
  /**
   * 🔴 <b>この便を起こしたタブ。画面はこれで引く —— 「いまのタブの顧客」では引かない。</b>
   *
   * <p>伝票画面の顧客は<b>走っている最中に変わる</b>（客が「車号が違う、うちじゃない」と言い、
   * 顧客名を 1 文字打つ・✕ を押す・別の客を選ぶ。どれも `tab.customerId` を書き換える）。
   * 顧客で引くと、その瞬間に帯も小札も消え、<b>走っている依頼が画面のどこからも
   * 到達不能</b>になる —— 中止も、読み取り結果の反映も押せない。
   * 機械は原稿台を読み続けているのに、止める手段が無い。</p>
   *
   * <p>これは旧 `useScanJob(customerId)` が「保存する側」で犯していた誤りを、
   * <b>「取り出す側」で繰り返す</b>形。3 名の反証がそれぞれ独立にこの穴を突いた。</p>
   *
   * <p>大王の裁定 2026-09-04:「条留着、写明『这一便是给○○的』」——
   * 顧客が入れ替わっても帯は消さず、宛先を名乗ったまま残す。</p>
   */
  tabId?: string | null;
  /**
   * 依頼したときの相手。<b>null = 顧客未定</b>（V77 の預かりへ入る便）。
   * 「まだ読んでいない」ではなく「相手がまだ居ない」——`undefined` と混ぜない。
   */
  customerId: number | null;
  /** 顧客未定の便で分かっている唯一の手掛かり。紙の見出しにも使う */
  plateNo?: string | null;
  /**
   * <b>押した時点</b>の顧客名。あとでタブの客が変わっても動かさない ——
   * 帯が「この便は ◯◯ さん宛て」と名乗るための控え。
   */
  customerName?: string | null;
  side: DocumentSide;
  mode: ScanJobMode;
  startedAt: number;
  job: ScanJob | null;
  /**
   * 画面が読む唯一の状態。
   * - `starting` … POST がまだ返っていない（この間も「中止」を出す）
   * - `running` … 代理が動いている
   * - `printWait` … 画像は上がった。紙の結果を待っている
   * - `done` / `failed` / `cancelled` / `timeout` … 終わり
   * - `offline` … 代理が居ない・複合機が ERROR（後端が 409 で断った）
   *
   * <p>⚠️ <b>union の正本は `utils/idDocument.ts` の {@link IdScanPhase}</b> ——
   * 帯の面を決める純関数がこれで `switch` するので、2 か所に書くと
   * 状態を足した日に片方が黙って既定へ落ちる。</p>
   */
  phase: IdScanPhase;
  /** 後端が付けた短い理由。PII を含まない約束 */
  error?: string | null;
  /** 顧客未定の便が入った預かり行（後端の /result が返す） */
  intakeId?: number | null;
  /**
   * 🔴 <b>控えの状態を引き直す必要がある。</b>
   *
   * <p>読み取りが成功しても、小札は `IdDocumentStatus.copied` を見ているので
   * <b>赤い「未コピー」のまま固まる</b> —— 控えは後端に在るのに、現場は
   * 「保存されなかった」と読んで<b>もう一度撮る</b>。しかも「介入感は消えないことで作る」
   * 仕掛けが、そのまま<b>恒久的な誤警報</b>に化ける。</p>
   *
   * <p>ドライバは結末を見たときにこれを立て、画面側が状態を引き直したら降ろす。</p>
   */
  statusStale?: boolean;
  /**
   * 🔴 <b>人がまだ結末を見ていない。</b>
   *
   * <p>これが「介入感」の本体。計画 §5.3b:「介入感は<b>消えないこと</b>で作る。
   * 飛び出す弾窓で作らない —— 伝票を打っている最中に焦点が飛ぶのは、
   * この機能が防ごうとしている事故より高い頻度で実害を出す」。</p>
   *
   * <p>終わってもこれが true の間、小札は色のまま残る。人が見たら降ろす。</p>
   */
  acknowledged: boolean;
}

interface IdScanState {
  /** jobId → 現在地 */
  entries: Record<number, IdScanEntry>;

  /**
   * 読み取りを頼む。<b>顧客が決まっていなくてよい</b>（customerId=null で預かりへ）。
   *
   * @returns 立った依頼の jobId。断られたら null（理由は entry の phase/error を見る）
   */
  start(input: {
    customerId: number | null;
    /** この便を起こしたタブ。画面はこれで引く（顧客では引かない） */
    tabId?: string | null;
    plateNo?: string | null;
    customerName?: string | null;
    side: DocumentSide;
    mode: ScanJobMode;
  }): Promise<number | null>;

  /** 人が止める。後端へも投げる（失敗しても手元は止める） */
  cancel(jobId: number): Promise<void>;

  /** 人が結末を見た。小札の色を降ろす */
  acknowledge(jobId: number): void;

  /** 帳簿から落とす（見終わって、もう画面に出す必要が無い） */
  forget(jobId: number): void;

  /** 駆動側が使う内部更新。画面からは呼ばない */
  patch(jobId: number, patch: Partial<IdScanEntry>): void;
}

/**
 * 顧客が決まっていない便を表す鍵。
 * <b>0 や -1 を使わない</b> —— 実在する顧客番号と紛れる形にしない。
 */
const UNOWNED = null;

/**
 * 依頼が立たなかった行に付ける鍵。
 * <b>顧客 ID から作らない</b> —— 同じ客が続けて 2 回断られると同じ鍵になり、
 * 1 件目が黙って消える（＝断られた事実が 1 つ失われる）。
 * 後端の jobId は正なので、負の側だけを使えば混ざらない。
 */
let localKeySeq = 0;
function nextLocalKey(): number {
  localKeySeq -= 1;
  return localKeySeq;
}

export const useIdScanStore = create<IdScanState>((set, get) => ({
  entries: {},

  async start(input) {
    const startedAt = Date.now();
    const provisional: IdScanEntry = {
      jobId: -1,
      customerId: input.customerId ?? UNOWNED,
      tabId: input.tabId ?? null,
      plateNo: input.plateNo ?? null,
      customerName: input.customerName ?? null,
      side: input.side,
      mode: input.mode,
      startedAt,
      job: null,
      phase: 'starting',
      acknowledged: true,
      intakeId: null,
    };
    try {
      const res =
        input.customerId == null
          ? await idDocumentIntakeApi.createScanJob({
              plateNo: input.plateNo ?? undefined,
              side: input.side,
              mode: input.mode,
            })
          : await idDocumentApi.createScanJob(input.customerId, {
              side: input.side,
              mode: input.mode,
            });
      const job = res.data ?? null;
      if (job == null || typeof job.id !== 'number') return null;
      set((s) => ({
        entries: {
          ...s.entries,
          [job.id]: { ...provisional, jobId: job.id, job, phase: 'running' },
        },
      }));
      return job.id;
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      // 409 は「代理が居ない / 複合機が ERROR」。それ以外の失敗と混ぜない
      //（原因が違うと打つ手も違う —— 409 はファイル選択へ誘導、それ以外は押し直し）
      const phase = status === 409 ? 'offline' : 'failed';
      // 依頼が立っていないので jobId が無い。負の鍵で置く（人に「断られた」を見せるため）。
      // ⚠️ 顧客 ID から作らない —— 同じ客の 2 便が<b>同じ鍵に落ちて互いを潰す</b>。
      //    単調減少のカウンタなら衝突しない（後端の id は正なので混ざらない）。
      const key = nextLocalKey();
      set((s) => ({
        entries: {
          ...s.entries,
          [key]: {
            ...provisional,
            jobId: key,
            phase,
            // 🔴 空文字にしない —— 理由が空だと画面は「何も言わずに失敗した」になる。
            //    後端が落ちて手前の nginx が本文の無い 5xx を返す日に実際に空になる
            //   （`getApiErrorMessage` は switch に無い status では fallback を返す）。
            error: getApiErrorMessage(err, tNow('idScan.requestFailed')),
            acknowledged: false,
          },
        },
      }));
      return null;
    }
  },

  async cancel(jobId) {
    const entry = get().entries[jobId];
    if (entry == null) return;
    // 手元は先に止める。通信が転んでも押した人には「止めた」が見える必要がある
    //（⚠️ ただし後端が受けたかは別問題。A 組の残件「中止の通信失敗を成功と言う」は
    //   ここで正直に error を残すことで塞ぐ）
    get().patch(jobId, { phase: 'cancelled', acknowledged: true });
    if (jobId < 0) return; // 依頼が立っていない（断られた行）
    try {
      if (entry.customerId == null) await idDocumentIntakeApi.cancelScanJob(jobId);
      else await idDocumentApi.cancelScanJob(entry.customerId, jobId);
    } catch (err) {
      // 🔴 握りつぶさない。取り消せなかったことは人に伝わる必要がある ——
      //    伝えないと「止めたつもりの依頼」が数秒後に原稿台を読む
      get().patch(jobId, { error: getApiErrorMessage(err, ''), acknowledged: false });
    }
  },

  acknowledge(jobId) {
    get().patch(jobId, { acknowledged: true });
  },

  forget(jobId) {
    set((s) => {
      if (s.entries[jobId] == null) return s;
      const next = { ...s.entries };
      delete next[jobId];
      return { entries: next };
    });
  },

  patch(jobId, patch) {
    set((s) => {
      const cur = s.entries[jobId];
      if (cur == null) return s;
      return { entries: { ...s.entries, [jobId]: { ...cur, ...patch } } };
    });
  },
}));

/* ══════════════════════════════════════════════════════════════════
   選択子（画面はここだけを読む）
   ══════════════════════════════════════════════════════════════════ */

/**
 * 🔴 <b>そのタブが起こした便。画面はこれを使う。</b>
 *
 * <p>顧客で引くと、走っている最中に客が入れ替わった瞬間に見失う
 * （中止も結末も到達不能になる）。タブは走っている間ずっと同じ。</p>
 *
 * <p>複数在れば<b>新しい順</b>。ただし<b>古い便を捨てない</b> ——
 * 2 便目が 1 便目を画面から締め出すと、1 便目の中止が押せなくなる。</p>
 */
export function entriesForTab(
  entries: Record<number, IdScanEntry>,
  tabId: string | null | undefined
): IdScanEntry[] {
  if (tabId == null) return [];
  return Object.values(entries)
    .filter((e) => e.tabId === tabId)
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** 画面に出し続けるべきか（動いている、または結末を人がまだ見ていない） */
export function isEntryVisible(entry: IdScanEntry): boolean {
  return isEntryActive(entry) || !entry.acknowledged;
}

/** そのタブで画面に出すべき便（動いている or 未確認）。古い便も落とさない */
export function visibleEntriesForTab(
  entries: Record<number, IdScanEntry>,
  tabId: string | null | undefined
): IdScanEntry[] {
  return entriesForTab(entries, tabId).filter(isEntryVisible);
}

/** その顧客で今動いている／結末を見ていない 1 件。無ければ undefined */
export function findEntryForCustomer(
  entries: Record<number, IdScanEntry>,
  customerId: number | null | undefined
): IdScanEntry | undefined {
  if (customerId == null) return undefined;
  // 新しいものを優先（同じ客の撮り直しは後の便が本物）
  return Object.values(entries)
    .filter((e) => e.customerId === customerId)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
}

/** 顧客未定で走っている／結末を見ていない便（受付の画面が出す） */
export function unownedEntries(entries: Record<number, IdScanEntry>): IdScanEntry[] {
  return Object.values(entries)
    .filter((e) => e.customerId == null)
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** まだ動いている（輪詢を続ける） */
export function isEntryActive(entry: IdScanEntry): boolean {
  return entry.phase === 'starting' || entry.phase === 'running' || entry.phase === 'printWait';
}

/* ══════════════════════════════════════════════════════════════════
   常駐ドライバ
   ══════════════════════════════════════════════════════════════════ */

/** 輪詢の間隔。人が原稿台の前で待つ時間なので、遅すぎると「壊れている」に見える */
const POLL_INTERVAL_MS = 1500;

/**
 * 読み取りが終わってから、紙のコピーの結果を待つ窓。
 * <b>先に画像を上げてから印刷する</b>ので、印刷が転んでも控えは残る。
 */
const PRINT_RESULT_WINDOW_MS = 40_000;

/** 走っている輪詢。二重に張らないための番人（モジュール変数 — 再描画を誘発しない） */
let timer: number | null = null;

/**
 * すべての読み取りを 1 本の輪詢で進める。<b>App のマウントで 1 回だけ</b>呼ぶ。
 *
 * <h2>🔴 なぜ Layout の中ではなく App なのか</h2>
 *
 * <p>{@code PinGate} は施錠中に children を<b>描画しない</b>（モーダルで覆うのではなく
 * 差し替える）。しかも {@code document.hidden} になった瞬間に施錠する。つまり
 * Layout の中に置くと、<b>別のアプリへ切り替えて戻っただけで</b>、あるいは
 * 保護対象の画面（/customers など）へ移っただけで、走っている読み取りが丸ごと消える。
 * それは大王の裁定「不耽误标签间的跳转」がまさに禁じている振る舞い。</p>
 *
 * <p>手本は {@code startEditLogRecording()} —— コンポーネントではなく普通の関数なので
 * PinGate の手が届かない。</p>
 *
 * @param onEvent 結末の知らせ方（toast 等）。<b>焦点は奪わない</b>こと
 * @returns 止める関数
 */
export function startIdScanDriver(onEvent?: (entry: IdScanEntry) => void): () => void {
  if (timer != null) return () => {};

  const tick = async () => {
    const state = useIdScanStore.getState();
    const active = Object.values(state.entries).filter(isEntryActive);
    if (active.length === 0) return;

    for (const entry of active) {
      if (entry.jobId < 0) continue; // 依頼が立っていない行
      // 画面側の締切。後端の失効（3 分）より短く、押した人が待ちくたびれる前に諦める
      if (entry.phase !== 'printWait' && scanJobTimedOut(entry.startedAt, Date.now())) {
        state.patch(entry.jobId, { phase: 'timeout', acknowledged: false });
        onEvent?.({ ...entry, phase: 'timeout', acknowledged: false });
        continue;
      }
      try {
        const res =
          entry.customerId == null
            ? await idDocumentIntakeApi.getScanJob(entry.jobId)
            : await idDocumentApi.getScanJob(entry.customerId, entry.jobId);
        const job = res.data ?? null;
        if (job == null) continue;

        const terminal = isScanJobTerminal(job.status);
        if (!terminal) {
          state.patch(entry.jobId, { job });
          continue;
        }

        if (job.status === 'DONE') {
          // 紙を頼んだ便は、印刷の結果が届くまでもう少しだけ見る。
          // ⚠️ ただし待ちきれなくても「保存されていない」わけではない（画像が先）
          const waitingForPaper =
            scanJobPrintsCopy(job) && job.printed == null &&
            Date.now() - entry.startedAt < PRINT_RESULT_WINDOW_MS;
          const phase = waitingForPaper ? 'printWait' : 'done';
          // 控えが増えたので、小札が読んでいる状態は古くなった。
          // 立てておかないと「保存できたのに赤いまま」になり、現場がもう一度撮る
          state.patch(entry.jobId, {
            job, phase, acknowledged: phase !== 'done', statusStale: phase === 'done',
            // 顧客未定の便はここで初めて預かり行の id が分かる。
            // 控えないと、顧客が決まっても<b>紐付ける先を指定できない</b>
            intakeId: job.intakeId ?? entry.intakeId ?? null,
          });
          if (phase === 'done') onEvent?.({ ...entry, job, phase, acknowledged: false });
          continue;
        }

        const phase = job.status === 'CANCELLED' ? 'cancelled'
          : job.status === 'EXPIRED' ? 'timeout' : 'failed';
        state.patch(entry.jobId, {
          job,
          phase,
          error: job.errorMessage ?? null,
          // 取消は人が自分でやったことなので知らせ直さない
          acknowledged: phase === 'cancelled',
        });
        if (phase !== 'cancelled') {
          onEvent?.({ ...entry, job, phase, acknowledged: false, error: job.errorMessage ?? null });
        }
      } catch {
        // 1 回の通信失敗で諦めない（現場の Wi-Fi は途切れる）。
        // 締切のほうが最後には拾うので、ここでは何もしない
      }
    }
  };

  timer = window.setInterval(() => { void tick(); }, POLL_INTERVAL_MS);
  return () => {
    if (timer != null) window.clearInterval(timer);
    timer = null;
  };
}

/** テスト用。輪詢の二重防止を跨いで張り直せるようにする */
export function __resetIdScanDriverForTest(): void {
  if (timer != null) window.clearInterval(timer);
  timer = null;
}

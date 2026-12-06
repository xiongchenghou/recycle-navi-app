// ========== F5 同期健全性 純関数ヘルパー ==========
// SyncHealthPage と Dashboard のバナーで共用。
// 表示ラベル・色調・鮮度判定・期間の既定値とクランプを集約する。

import type { SyncHealthStatus, SyncHealthGapKind } from '../types';
import type { TranslateParams, TranslationKey } from '../i18n';

type SyncHealthTranslate = (key: TranslationKey, params?: TranslateParams) => string;

function translated(
  t: SyncHealthTranslate | undefined,
  key: TranslationKey,
  fallback: string,
  params?: TranslateParams,
): string {
  return t ? t(key, params) : fallback;
}

/** 後端が 400 で拒否する上限（両端含む日数）。UI 側で先回りして抑える */
export const SYNC_HEALTH_MAX_RANGE_DAYS = 62;

/** 推移ビューの既定日数（両端含む） */
export const SYNC_HEALTH_DEFAULT_RANGE_DAYS = 14;

/** 表示の色調。muted = 警報にしない（営業時間外・データなし） */
export type SyncHealthTone = 'green' | 'amber' | 'red' | 'muted';

// ---------- ステータス表示 ----------

export const SYNC_HEALTH_STATUS_LABELS: Record<SyncHealthStatus, string> = {
  OK: 'OK',
  WARN: '注意',
  ALERT: '要確認',
};

export const SYNC_HEALTH_STATUS_TONES: Record<SyncHealthStatus, SyncHealthTone> = {
  OK: 'green',
  WARN: 'amber',
  ALERT: 'red',
};

/** ステータスの表示文言。未取得（null）は '—' */
export function statusLabel(
  status: SyncHealthStatus | null | undefined,
  t?: SyncHealthTranslate,
): string {
  if (!status) return '—';
  if (status === 'OK') return 'OK';
  if (status === 'WARN') return translated(t, 'syncHealth.status.warn', '注意');
  if (status === 'ALERT') return translated(t, 'syncHealth.status.alert', '要確認');
  return SYNC_HEALTH_STATUS_LABELS[status] ?? status;
}

/** ステータスの色調。未取得・未知の値は muted（勝手に警報色にしない） */
export function statusTone(status: SyncHealthStatus | null | undefined): SyncHealthTone {
  if (!status) return 'muted';
  return SYNC_HEALTH_STATUS_TONES[status] ?? 'muted';
}

// ---------- 欠番の種別 ----------

export const SYNC_HEALTH_GAP_KIND_LABELS: Record<SyncHealthGapKind, string> = {
  MISSING: '未着',
  RECYCLED_OR_MISSING: '再利用済みの可能性',
};

const GAP_KIND_TONES: Record<SyncHealthGapKind, SyncHealthTone> = {
  MISSING: 'red',
  RECYCLED_OR_MISSING: 'amber',
};

/** 欠番種別の表示文言。未知の値はそのまま返す（表示が空になるのを防ぐ） */
export function gapKindLabel(
  kind: SyncHealthGapKind | null | undefined,
  t?: SyncHealthTranslate,
): string {
  if (!kind) return '—';
  if (kind === 'MISSING') return translated(t, 'syncHealth.gapKind.missing', '未着');
  if (kind === 'RECYCLED_OR_MISSING') {
    return translated(t, 'syncHealth.gapKind.recycledOrMissing', '再利用済みの可能性');
  }
  return SYNC_HEALTH_GAP_KIND_LABELS[kind] ?? kind;
}

/** 欠番種別の色調。断定できない RECYCLED_OR_MISSING は赤にしない */
export function gapKindTone(kind: SyncHealthGapKind | null | undefined): SyncHealthTone {
  if (!kind) return 'muted';
  return GAP_KIND_TONES[kind] ?? 'muted';
}

/** 伝票番号の表示形式（JW-38851） */
export function formatSlipNo(slipNo: number): string {
  return `JW-${slipNo}`;
}

// ---------- 同期の新しさ ----------

export interface StalenessDisplay {
  text: string;
  tone: SyncHealthTone;
  /**
   * この値が状態判定に効いていない（＝参考値）か。
   * 過去日は後端が鮮度を status から除外しているため true。UI は「参考値」チップを出す。
   */
  reference: boolean;
}

/** 後端がしきい値を返さない場合の既定（分）。「注意」に切り替わる */
export const DEFAULT_STALE_WARN_MINUTES = 30;
/** 後端がしきい値を返さない場合の既定（分）。「要確認」に切り替わる */
export const DEFAULT_STALE_ALERT_MINUTES = 60;

export interface StaleThresholds {
  warn: number;
  alert: number;
}

/**
 * 実効しきい値を決める。後端の設定値（staleWarnMinutes / staleAlertMinutes）が
 * 正の有限数で届いていればそれを使い、無ければ既定の 30 / 60 に落ちる。
 * 前端に数字を焼き込むと、後端の設定を変えた日に画面だけ嘘をつく。
 */
export function resolveStaleThresholds(
  warnMinutes?: number | null,
  alertMinutes?: number | null
): StaleThresholds {
  const usable = (v: number | null | undefined): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0;
  return {
    warn: usable(warnMinutes) ? Math.floor(warnMinutes) : DEFAULT_STALE_WARN_MINUTES,
    alert: usable(alertMinutes) ? Math.floor(alertMinutes) : DEFAULT_STALE_ALERT_MINUTES,
  };
}

export interface StalenessInput {
  /** 営業時間内か */
  inBusinessHours: boolean;
  /**
   * 対象日が本日か。false（過去日）のとき鮮度は後端の status に含まれないため、
   * 画面側も決して警報色にしない — 同じ画面でピルが OK、カードが赤、は最悪の矛盾。
   */
  isToday: boolean;
  /**
   * 判定の起点が実際の取込実績ではなく「当日の営業開始時刻」か（後端 lagBaselineIsFloor）。
   * true のとき WARN 段は飛ばす。後端と同じ口径にするための入力。
   */
  lagBaselineIsFloor?: boolean;
  /**
   * 後端がしきい値を当てている分数（syncLagMinutes）。
   * 表示する経過分と判定に使う分数は別物なので、色調はこちらで決める。
   * 省略時は表示値（staleMinutes）をそのまま判定に使う（旧後端フォールバック）。
   */
  judgedMinutes?: number | null;
  /** 後端の実効しきい値（省略時は 30 / 60） */
  warnMinutes?: number | null;
  alertMinutes?: number | null;
}

/** 経過分を日本語に整形（60分以上は時間・24時間以上は日でまとめる） */
function formatElapsed(minutes: number, t?: SyncHealthTranslate): string {
  if (minutes < 60) {
    return translated(t, 'syncHealth.elapsed.minutes', `${minutes}分前`, { count: minutes });
  }
  if (minutes < 60 * 24) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0
      ? translated(t, 'syncHealth.elapsed.hours', `${h}時間前`, { hours: h })
      : translated(t, 'syncHealth.elapsed.hoursMinutes', `${h}時間${m}分前`, {
          hours: h,
          minutes: m,
        });
  }
  const days = Math.floor(minutes / (60 * 24));
  return translated(t, 'syncHealth.elapsed.days', `${days}日前`, { count: days });
}

/**
 * 最終同期からの経過時間の表示と色調。
 *
 * 決して警報色にしない条件（後端の status 判定と揃える）:
 * - 過去日（isToday=false）— 後端は過去日の status から鮮度を除外している。
 *   ここで赤くすると「ピルは OK なのにカードは赤」という自己矛盾になる。参考値として muted 表示。
 * - 営業時間外 — 夜間や休日に Excel が動いていないのは正常。ここを赤くすると
 *   本当に危ない平日日中の赤が信用されなくなる。
 * - 同期記録なし — 後端は status からこのケースを除外している（赤にしない）。
 *
 * 上記以外（本日・営業時間内）のみ、実効しきい値超で amber / red。
 *
 * @param staleMinutes 最終同期からの経過分。null = 同期記録なし
 */
export function formatStaleness(
  staleMinutes: number | null | undefined,
  input: StalenessInput,
  t?: SyncHealthTranslate,
): StalenessDisplay {
  const reference = !input.isToday;

  if (staleMinutes == null || !Number.isFinite(staleMinutes)) {
    // 一度も同期が届いていない。後端はこれを status に含めないので前端も警報にしない
    return {
      text: translated(t, 'syncHealth.staleness.noRecord', '同期記録なし'),
      tone: 'muted',
      reference,
    };
  }

  const minutes = Math.max(0, Math.floor(staleMinutes));
  const text = formatElapsed(minutes, t);
  if (reference || !input.inBusinessHours) return { text, tone: 'muted', reference };

  // 色は「後端がしきい値を当てている値」で決める。表示値で色を付けると
  // status とずれ、また FIX A と同じ「ピルは OK・カードは赤」を作ってしまう
  const judged =
    typeof input.judgedMinutes === 'number' && Number.isFinite(input.judgedMinutes)
      ? Math.max(0, Math.floor(input.judgedMinutes))
      : minutes;

  const { warn, alert } = resolveStaleThresholds(input.warnMinutes, input.alertMinutes);
  if (judged > alert) return { text, tone: 'red', reference };
  // 起点が営業開始時刻（地板）のときは WARN 段を飛ばす。その数字は「取込が止まっている分数」
  // ではなく「営業開始から経った分数」でしかなく、月曜の朝に Web で1枚入力しただけで
  // 琥珀になってしまう。後端 computeStatus も同じ条件で WARN を飛ばしている
  // — 片方だけに書くと、ピルは緑・カードは琥珀という 1 画面 2 状態が生まれる。
  if (!input.lagBaselineIsFloor && judged > warn) return { text, tone: 'amber', reference };
  return { text, tone: 'green', reference };
}

// ---------- VBA の最終アクセス（ハートビート） ----------

export interface HeartbeatDisplay {
  /** カードに出す1行（例: 「最終アクセス: 12分前」） */
  text: string;
  /** その値が何を意味するか。後端の但し書きをそのまま伝える */
  note: string;
}

/**
 * VBA が最後に読み取り系エンドポイントへ到達した時刻の表示。
 *
 * <b>これは定期的な鼓動ではない</b> — 後端が明言しているとおり、VBA の10分タイマーは
 * 現状起動されていないため、この値は「誰かが Excel を操作した」記録にすぎない。
 * したがって:
 * - 同期ラグとは別の行に、補助情報として出す
 * - <b>カードの色調（severity）には一切影響させない</b> — 状態判定は後端が済ませている
 * - <b>後端も同期ラグの判定には使っていない</b>（表示専用）。Excel を開いて眺めるだけで
 *   新しくなる値なので、基準にすると取込が全断している日ほどラグが消えてしまう。
 *   この但し書きを画面から落とすと、現場が「最終アクセスが新しい＝同期は生きている」と
 *   読んでしまう — 2026-07-28〜30 を3日間緑にしたのと同じ誤読になる。
 *
 * @returns 記録が無ければ null（行そのものを出さない）
 */
export function formatHeartbeat(
  lastVbaHeartbeatAt?: string | null,
  heartbeatMinutes?: number | null,
  t?: SyncHealthTranslate,
): HeartbeatDisplay | null {
  if (!lastVbaHeartbeatAt) return null;

  const usable =
    typeof heartbeatMinutes === 'number' && Number.isFinite(heartbeatMinutes);
  const text = usable
    ? translated(
        t,
        'syncHealth.heartbeat.lastAccess',
        `最終アクセス: ${formatElapsed(Math.max(0, Math.floor(heartbeatMinutes as number)))}`,
        { elapsed: formatElapsed(Math.max(0, Math.floor(heartbeatMinutes as number)), t) },
      )
    : translated(
        t,
        'syncHealth.heartbeat.unknownElapsed',
        '最終アクセス： 記録あり（経過時間は不明）',
      );

  return {
    text,
    note: translated(
      t,
      'syncHealth.heartbeat.note',
      'Excel が最後に Web を読んだ記録です。定期的な自動通信ではなく「Excel が操作された」痕跡のため、新しくても同期が動いている保証にはなりません。同期ラグの判定には使いません（表示専用）。',
    ),
  };
}

// ---------- Excel(VBA)連携の在/不在 ----------

export interface SyncHealthChannelCopy {
  /** ページ見出しの補足（1行） */
  headerNote: string;
  /**
   * 「なぜこの画面があるか」の差し替え本文。連携が生きている間は null
   * （画面は従来どおりの JSX 文面をそのまま出す — 文言を移し替えて劣化させない）。
   */
  intro: string | null;
  /** ダッシュボードのバナー本文 */
  bannerBody: string;
  /**
   * Excel 由来の3表示（最終同期・ハートビート・同期エラー）を描いてよいか。
   * false のとき画面はそれらを一切描かず、代わりに notice を出す。
   * <b>数字だけ残して意味が失われるのが最悪</b> — 「同期エラー 0」は
   * 「測っていない 0」と「本当に 0 件だった」を見分けられなくする。
   */
  showVbaSignals: boolean;
  /** showVbaSignals=false のときに出す説明。true なら null */
  notice: string | null;
}

/**
 * Excel 由来の健全性信号を測定するかで、画面の文言をまとめて切り替える。
 *
 * 判断材料は後端の vbaChannelRetired 1つだけ。undefined（旧後端 / 未デプロイ）は
 * 「測定あり」に倒す — 分からないときに勝手に監視を外したと言い切らないため。
 */
export function resolveChannelCopy(
  vbaChannelRetired?: boolean | null,
  t?: SyncHealthTranslate,
): SyncHealthChannelCopy {
  if (!vbaChannelRetired) {
    return {
      headerNote: translated(t, 'syncHealth.channel.activeHeader', 'Excel から Web への取りこぼし検知'),
      intro: null,
      bannerBody: translated(
        t,
        'syncHealth.channel.activeBanner',
        'Excel から Web へ届いていない伝票がある可能性があります',
      ),
      showVbaSignals: true,
      notice: null,
    };
  }
  return {
    headerNote: translated(t, 'syncHealth.channel.retiredHeader', '伝票番号の欠番・未入力日の検知'),
    intro: translated(
      t,
      'syncHealth.channel.retiredIntro',
      'Excel 由来の健全性信号は測定していません。この画面は (1) 伝票番号が飛んでいないか、(2) 営業日なのに伝票が1件も入っていないか、の2つを見張ります。Excel の緊急時書込み自体は引き続き受け付けます。',
    ),
    bannerBody: translated(
      t,
      'syncHealth.channel.retiredBanner',
      '伝票番号が飛んでいるか、営業日なのに伝票が入っていない可能性があります',
    ),
    showVbaSignals: false,
    notice: translated(
      t,
      'syncHealth.channel.retiredNotice',
      'Excel 由来の健全性信号は測定していません。伝票番号の欠番と「営業日なのに伝票0件」の検知、Excel の緊急時書込み受付は引き続き動作しています。',
    ),
  };
}

// ---------- 欠番の補完（復旧）可否 ----------

export interface GapRecoverability {
  /** 補完入力を開いてよいか */
  allowed: boolean;
  /** 不可の理由（allowed=true なら null）。ボタンの tooltip にそのまま出せる */
  reason: string | null;
}

/**
 * その欠番を補完入力してよいか。後端 {@code POST /slips/recover} の 409 と同じ口径。
 *
 * MISSING だけが補完できる。RECYCLED_OR_MISSING は「期限切れの伝票番号予約が残っている」
 * 状態で、Web の採番がこれから<b>再利用する</b>可能性がある番号。先回りして埋めると、
 * 後で採番された別の伝票と番号が衝突する。後端も同じ理由で 409 を返す。
 */
export function canRecoverGap(
  kind: SyncHealthGapKind | null | undefined,
  t?: SyncHealthTranslate,
): GapRecoverability {
  if (kind === 'MISSING') return { allowed: true, reason: null };
  if (kind === 'RECYCLED_OR_MISSING') {
    return {
      allowed: false,
      reason: translated(
        t,
        'syncHealth.recovery.recycledReason',
        'この番号は期限切れの伝票番号予約が残っており、今後の採番で再利用される可能性があります。今ここで補完すると、後から採番される伝票と番号が衝突するため登録できません。',
      ),
    };
  }
  return {
    allowed: false,
    reason: translated(
      t,
      'syncHealth.recovery.unknownReason',
      '欠番の種別が判別できないため補完できません。再計算してから確認してください。',
    ),
  };
}

// ---------- 補完入力フォームの検証 ----------

/** 後端 CreateSlipRequest の @Size(max = 7) と同じ上限 */
export const RECOVERY_MAX_ITEMS = 7;

export interface RecoveryItemInput {
  productName: string;
  /** 正味重量（文字列のまま検証する — 入力途中を弾かないため） */
  weight: string;
  unitPrice: string;
}

export interface RecoveryFormInput {
  /** YYYY-MM-DD */
  transactionDate: string;
  customerName: string;
  items: RecoveryItemInput[];
}

export interface RecoveryFormErrors {
  transactionDate: string | null;
  customerName: string | null;
  items: string | null;
}

export interface RecoveryFormValidation {
  /** true のときだけ送信してよい */
  valid: boolean;
  errors: RecoveryFormErrors;
  /** 実際に送信される行の添字（品名が入っている行） */
  filledRows: number[];
}

/** 数値として読めるか（空文字・記号は null） */
function toNum(s: string): number | null {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function rowHasAnyValue(item: RecoveryItemInput): boolean {
  return (
    item.productName.trim() !== '' ||
    item.weight.trim() !== '' ||
    item.unitPrice.trim() !== ''
  );
}

/**
 * 補完入力フォームの検証。後端 @Valid（customerName / items / grossWeight / unitPrice の
 * @NotNull）と {@code recoverSlip} の「元の取引日は必須」を前端で先に説明する。
 *
 * 取引日を空のまま送ると後端は 400 を返すが、それ以前に<b>本日の日付で登録される事故</b>を
 * 避けるのが目的（後端のメッセージ: 省略すると日次集計・税務CSVが狂う）。
 *
 * @param today 上限日。省略時は未来日チェックをしない
 */
export function validateRecoveryForm(
  input: RecoveryFormInput,
  today?: string,
  t?: SyncHealthTranslate,
): RecoveryFormValidation {
  const errors: RecoveryFormErrors = {
    transactionDate: null,
    customerName: null,
    items: null,
  };

  // ---- 取引日 ----
  const dateMs = parseDateStr(input.transactionDate);
  if (dateMs == null) {
    errors.transactionDate = translated(
      t,
      'slipRecovery.validation.dateRequired',
      '元の取引日を入力してください。本日の日付で登録すると日次集計・税務CSVがずれます。',
    );
  } else {
    const minMs = parseDateStr(SYNC_HEALTH_MIN_DATE) as number;
    const maxMs = today ? parseDateStr(today) : null;
    if (dateMs < minMs || (maxMs != null && dateMs > maxMs)) {
      const max = maxMs != null ? today as string : translated(t, 'syncHealth.today', '本日');
      errors.transactionDate = translated(
        t,
        'slipRecovery.validation.dateRange',
        `${SYNC_HEALTH_MIN_DATE} 〜 ${max} の範囲で入力してください。`,
        { min: SYNC_HEALTH_MIN_DATE, max },
      );
    }
  }

  // ---- 顧客名 ----
  if (input.customerName.trim() === '') {
    errors.customerName = translated(
      t,
      'slipRecovery.validation.customerRequired',
      '顧客名を入力してください。',
    );
  }

  // ---- 明細 ----
  const items = Array.isArray(input.items) ? input.items : [];
  const filledRows = items
    .map((it, i) => (it.productName.trim() !== '' ? i : -1))
    .filter((i) => i >= 0);

  if (filledRows.length === 0) {
    errors.items = translated(
      t,
      'slipRecovery.validation.itemRequired',
      '品名を入力した明細が1行以上必要です。',
    );
  } else if (filledRows.length > RECOVERY_MAX_ITEMS) {
    errors.items = translated(
      t,
      'slipRecovery.validation.itemLimit',
      `明細は${RECOVERY_MAX_ITEMS}行までです（伝票1枚の上限）。`,
      { count: RECOVERY_MAX_ITEMS },
    );
  } else {
    // 品名だけ空の行は「入力し忘れ」— 黙って捨てると1行少ない伝票が出来上がる
    const orphan = items.findIndex(
      (it) => it.productName.trim() === '' && rowHasAnyValue(it)
    );
    if (orphan >= 0) {
      errors.items = translated(
        t,
        'slipRecovery.validation.orphanRow',
        `明細${orphan + 1}行目: 重量・単価だけの行は登録できません。品名を入力するか、行を削除してください。`,
        { row: orphan + 1 },
      );
    } else {
      for (const i of filledRows) {
        const w = toNum(items[i].weight);
        const p = toNum(items[i].unitPrice);
        if (w == null || p == null) {
          errors.items = translated(
            t,
            'slipRecovery.validation.numeric',
            `明細${i + 1}行目: 重量と単価を数値で入力してください。`,
            { row: i + 1 },
          );
          break;
        }
        if (w < 0 || p < 0) {
          errors.items = translated(
            t,
            'slipRecovery.validation.nonNegative',
            `明細${i + 1}行目: 重量・単価に負の値は入力できません。`,
            { row: i + 1 },
          );
          break;
        }
      }
    }
  }

  const valid = !errors.transactionDate && !errors.customerName && !errors.items;
  return { valid, errors, filledRows };
}

// ---------- 欠番カードの状態 ----------

/**
 * 欠番カードの状態。
 * - skipped: 後端が走査を打ち切った。gapCount 0 でも「異常なし」とは言えない
 * - gaps:    欠番あり
 * - clear:   走査した上で欠番なし
 */
export type SyncHealthGapState = 'skipped' | 'gaps' | 'no-slips' | 'clear';

export interface GapCardState {
  state: SyncHealthGapState;
  tone: SyncHealthTone;
  /** カード本文 */
  message: string;
  /** 追加の一言（原因のあたり）。無ければ null */
  hint: string | null;
}

const GAP_SKIP_MESSAGE = '番号範囲が広すぎるため確認をスキップしました';
const GAP_SKIP_HINT =
  '取引日の入力ミス（年が違う伝票が1枚混ざる等）で番号の幅が跳ね上がるのが主な原因です。対象日の伝票番号を確認してください。';

const GAP_NO_SLIP_MESSAGE =
  'この日は伝票が1件も届いていないため、番号のつながりは確認できていません。';
const GAP_NO_SLIP_HINT =
  '営業日なのに1件も届いていません。まず Excel 側にこの日の伝票があるか見てください。Excel にあるのに Web に無い場合は、Excel を開いている PC が起動していて、ブックが開いたままかを確認してください（送信が止まっても Excel 側には何も表示されません）。';

export interface GapCardDayContext {
  /** その日に伝票が1枚でも届いているか。false のとき欠番検査はそもそも成立していない */
  hasSlips?: boolean | null;
  /** 後端が「営業日なのに終業後まで0件」と判定した日（status も WARN になっている） */
  zeroSlipBusinessDay?: boolean | null;
}

/**
 * 欠番カードの状態を決める。
 * scanSkipped=true のときに緑の「取りこぼしの兆候はありません」を出してはならない —
 * 後端は何も見ていないので、その緑は嘘になる。
 *
 * 同じ理由で<b>伝票0件の日にも緑を出してはならない</b>。番号が1つも無い日は
 * 「連番でつながっている」ことすら確認しようが無い。2026-07-28〜30 の3営業日は
 * まさにこの形（取込が丸ごと停止 → 0件）で、画面は3日間ずっと緑だった。
 */
export function resolveGapCardState(
  gapCount: number,
  scanSkipped?: boolean | null,
  day?: GapCardDayContext,
  t?: SyncHealthTranslate,
): GapCardState {
  if (scanSkipped) {
    return {
      state: 'skipped',
      tone: 'amber',
      message: translated(t, 'syncHealth.gapCard.skipped', GAP_SKIP_MESSAGE),
      hint: translated(t, 'syncHealth.gapCard.skippedHint', GAP_SKIP_HINT),
    };
  }
  if (gapCount > 0) {
    // 赤にしない（2026-08-14 大王の裁定）。本番実測で欠番は14営業日中12日出ており、
    // 60件すべて実害ゼロだった。毎日赤いカードは誰も読まなくなる。
    // 番号は使われたが伝票が届いていない、という事実だけを中立に伝える。
    return {
      state: 'gaps',
      tone: 'muted',
      message: translated(
        t,
        'syncHealth.gapCard.gaps',
        '番号は使われましたが、その伝票は Web に届いていません。' +
          '入力ミス（重量0・金額0 など）で送信が止まった打ち損じなら、そのままで問題ありません。' +
          '連番でまとまって空いている場合だけ、Excel 側の該当番号を確認してください。',
      ),
      hint: null,
    };
  }
  if (day?.hasSlips === false) {
    // 色は後端の判定に従う: 営業日の0件は WARN（琥珀）、休業日や営業時間中の0件は中立。
    // ここで独自に赤/緑を決めると、ピルとカードで違うことを言い出す。
    return {
      state: 'no-slips',
      tone: day.zeroSlipBusinessDay ? 'amber' : 'muted',
      message: translated(t, 'syncHealth.gapCard.noSlips', GAP_NO_SLIP_MESSAGE),
      hint: day.zeroSlipBusinessDay
        ? translated(t, 'syncHealth.gapCard.noSlipsHint', GAP_NO_SLIP_HINT)
        : null,
    };
  }
  return {
    state: 'clear',
    tone: 'green',
    message: translated(
      t,
      'syncHealth.gapCard.clear',
      '番号は連番でつながっています。取りこぼしの兆候はありません。',
    ),
    hint: null,
  };
}

// ---------- 欠番チップの溢れ ----------

export interface GapOverflow {
  /** チップとして描く件数 */
  shownCount: number;
  /** 「他 N件」の N。0 なら何も出さない */
  hiddenCount: number;
  /** 後端が gaps 配列自体を打ち切っている（gapCount > gaps.length） */
  truncated: boolean;
  /** そのまま描ける文言。null なら何も出さない */
  label: string | null;
}

/**
 * 「他 N件」の件数。
 * gaps 配列は後端が上限（500件）で打ち切るため、gaps.length から引くと過少申告になる。
 * 総数は必ず gapCount から数え、打ち切られている場合はその旨を明示する。
 */
export function resolveGapOverflow(
  gapCount: number,
  gapsLength: number,
  maxChips: number,
  t?: SyncHealthTranslate,
): GapOverflow {
  const total = Number.isFinite(gapCount) ? Math.max(0, Math.floor(gapCount)) : 0;
  const delivered = Number.isFinite(gapsLength) ? Math.max(0, Math.floor(gapsLength)) : 0;
  const cap = Number.isFinite(maxChips) ? Math.max(0, Math.floor(maxChips)) : 0;

  const shownCount = Math.min(cap, delivered);
  // 後端の総数と配列長が食い違う場合は総数を信じる（配列は打ち切られている側）
  const hiddenCount = Math.max(0, Math.max(total, delivered) - shownCount);
  const truncated = total > delivered;

  if (hiddenCount === 0) {
    return { shownCount, hiddenCount, truncated, label: null };
  }
  return {
    shownCount,
    hiddenCount,
    truncated,
    label: truncated
      ? translated(
          t,
          'syncHealth.gapOverflow.truncated',
          `他 ${hiddenCount}件（先頭 ${delivered} 件のみ表示）`,
          { hidden: hiddenCount, delivered },
        )
      : translated(t, 'syncHealth.gapOverflow.more', `他 ${hiddenCount}件`, {
          count: hiddenCount,
        }),
  };
}

// ---------- 確認範囲 ----------

export interface ScanRangeDisplay {
  /** 「確認範囲 …」の本文。伝票が1枚も無い日は説明文 */
  text: string;
  /** 当日自身の番号範囲（確認範囲と異なるときだけ非 null） */
  dayText: string | null;
}

const NO_SLIP_TEXT = 'この日の伝票はまだありません';

function rangeText(from: number, to: number, t?: SyncHealthTranslate): string {
  return translated(
    t,
    'syncHealth.scanRange.range',
    `確認範囲 ${formatSlipNo(from)} 〜 ${formatSlipNo(to)}`,
    { from: formatSlipNo(from), to: formatSlipNo(to) },
  );
}

/**
 * 「確認範囲」の表示。
 * 後端が実走査した窓（scanFrom〜scanTo）は前日の最大番号+1 から始まるため、
 * 当日自身の範囲（slipNoMin〜slipNoMax）より広い。何を確認したかを正しく伝えるには
 * 走査窓を出す必要がある。走査窓が無い（旧後端）場合のみ当日範囲にフォールバックする。
 */
export function resolveScanRange(d: {
  scanFrom?: number | null;
  scanTo?: number | null;
  slipNoMin?: number | null;
  slipNoMax?: number | null;
}, t?: SyncHealthTranslate): ScanRangeDisplay {
  const num = (v: number | null | undefined): v is number =>
    typeof v === 'number' && Number.isFinite(v);
  const hasDay = num(d.slipNoMin) && num(d.slipNoMax);
  const dayOwn = hasDay ? rangeText(d.slipNoMin as number, d.slipNoMax as number, t) : null;

  if (num(d.scanFrom) && num(d.scanTo)) {
    const text = rangeText(d.scanFrom, d.scanTo, t);
    const dayText =
      hasDay && (d.slipNoMin !== d.scanFrom || d.slipNoMax !== d.scanTo)
        ? translated(
            t,
            'syncHealth.scanRange.day',
            `当日の番号 ${formatSlipNo(d.slipNoMin as number)} 〜 ${formatSlipNo(d.slipNoMax as number)}`,
            {
              from: formatSlipNo(d.slipNoMin as number),
              to: formatSlipNo(d.slipNoMax as number),
            },
          )
        : null;
    return { text, dayText };
  }

  // 旧後端フォールバック: 走査窓が無いので当日範囲で代用する
  return {
    text: dayOwn ?? translated(t, 'syncHealth.scanRange.noSlips', NO_SLIP_TEXT),
    dayText: null,
  };
}

// ---------- 日付・期間 ----------

const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Date（ローカル）→ YYYY-MM-DD */
export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** YYYY-MM-DD → UTC ミリ秒（暦として妥当でなければ null）。DST の影響を避けるため UTC で計算する */
function parseDateStr(s: string): number | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return ms;
}

function fromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** 推移ビューの既定期間（当日を含む直近 14 日） */
export function defaultRange(today: Date = new Date()): { from: string; to: string } {
  const to = toDateStr(today);
  const baseMs = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const from = fromUtcMs(baseMs - (SYNC_HEALTH_DEFAULT_RANGE_DAYS - 1) * DAY_MS);
  return { from, to };
}

export interface ClampedRange {
  from: string;
  to: string;
  /** 入力がそのまま使えず調整された場合 true（UI はヒントを出す） */
  clamped: boolean;
}

/**
 * 期間を後端の上限（62日・両端含む）内に収める。
 * - 上限超 → to を固定して from を後ろにずらす（直近が見たいはずなので新しい側を残す）
 * - from > to → 1 日に潰す（無意味なリクエストを投げない）
 * - どちらかが日付として読めない → そのまま返す（clamped=false、呼び出し側で弾く）
 */
export function clampRange(from: string, to: string): ClampedRange {
  const fromMs = parseDateStr(from);
  const toMs = parseDateStr(to);
  if (fromMs == null || toMs == null) return { from, to, clamped: false };

  if (fromMs > toMs) return { from: to, to, clamped: true };

  const days = Math.round((toMs - fromMs) / DAY_MS) + 1; // 両端含む
  if (days <= SYNC_HEALTH_MAX_RANGE_DAYS) return { from, to, clamped: false };

  return {
    from: fromUtcMs(toMs - (SYNC_HEALTH_MAX_RANGE_DAYS - 1) * DAY_MS),
    to,
    clamped: true,
  };
}

// ---------- 期間入力の検証（リクエストを投げてよいか） ----------

/** これより前の日付は業務上あり得ない（後端もスナップショット日付を制限する） */
export const SYNC_HEALTH_MIN_DATE = '2000-01-01';

export interface SyncRange {
  from: string;
  to: string;
}

export interface RangeValidation {
  /** true のときだけリクエストを投げてよい */
  valid: boolean;
  /** valid のときのクランプ済み期間。invalid なら null */
  range: SyncRange | null;
  /** クランプで入力が調整された */
  clamped: boolean;
  /** 画面に出すヒント。null なら何も出さない */
  hint: string | null;
}

/**
 * 期間入力を検証する。
 *
 * date 入力は1文字ごとに onChange が飛ぶため、空文字や「2026-0」のような
 * 途中状態がそのまま state に入る。それを後端に投げると 400 が返り、
 * 画面には「データがありません」と出る — 操作者から見れば原因不明の空表示になる。
 * 読める日付が両端そろい、常識的な窓に収まっているときだけ投げる。
 *
 * @param today 上限日（省略時は未来日チェックをしない）
 */
export function validateRange(
  from: string,
  to: string,
  today?: string,
  t?: SyncHealthTranslate,
): RangeValidation {
  const invalid = (hint: string): RangeValidation => ({
    valid: false,
    range: null,
    clamped: false,
    hint,
  });

  const fromMs = parseDateStr(from);
  const toMs = parseDateStr(to);
  if (fromMs == null || toMs == null) {
    return invalid(
      translated(
        t,
        'syncHealth.range.required',
        '開始日と終了日を入力してください（未入力の間は読み込みません）。',
      ),
    );
  }

  const minMs = parseDateStr(SYNC_HEALTH_MIN_DATE) as number;
  const maxMs = today ? parseDateStr(today) : null;
  const upper = maxMs ?? Math.max(fromMs, toMs);
  if (fromMs < minMs || toMs < minMs || fromMs > upper || toMs > upper) {
    const max = maxMs != null ? today as string : translated(t, 'syncHealth.today', '本日');
    return invalid(
      translated(
        t,
        'syncHealth.range.bounds',
        `${SYNC_HEALTH_MIN_DATE} 〜 ${max} の範囲で入力してください。`,
        { min: SYNC_HEALTH_MIN_DATE, max },
      ),
    );
  }

  const c = clampRange(from, to);
  const range = { from: c.from, to: c.to };
  if (!c.clamped) return { valid: true, range, clamped: false, hint: null };

  return {
    valid: true,
    range,
    clamped: true,
    hint:
      c.from === c.to
        ? translated(
            t,
            'syncHealth.range.reversed',
            `開始日が終了日より後だったため、${c.to} の1日だけを表示します。`,
            { date: c.to },
          )
        : translated(
            t,
            'syncHealth.range.clamped',
            `まとめて表示できるのは最大 ${SYNC_HEALTH_MAX_RANGE_DAYS} 日です。開始日を ${c.from} に調整しました。`,
            { count: SYNC_HEALTH_MAX_RANGE_DAYS, from: c.from },
          ),
  };
}

/** 期間の同一性（オブジェクト参照ではなく値で比較する） */
export function sameRange(a: SyncRange | null | undefined, b: SyncRange | null | undefined): boolean {
  if (a == null || b == null) return false;
  return a.from === b.from && a.to === b.to;
}

/**
 * 推移レスポンスを画面に書いてよいか。
 *
 * エポックだけでは足りない: 再計算後のリフレッシュは「期間を変えた操作」ではないので
 * エポックを進めない（進めると、その瞬間に走っている新期間のリクエストを殺す）。
 * 代わりに「投げたときの期間 == 今選ばれている期間」も確認して、
 * 古い期間の行を新しい見出しの下に描く事故を防ぐ。
 */
export function shouldApplyRangeResponse(
  requested: SyncRange,
  current: SyncRange,
  epochIsCurrent: boolean
): boolean {
  return epochIsCurrent && sameRange(requested, current);
}

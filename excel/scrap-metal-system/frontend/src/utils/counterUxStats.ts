/**
 * OCR 利用統計の看板（ADMIN）の判断（大王 2026-10-18「就好像 google 广告分析一下」・D 草稿 v2 点頭）。
 *
 * <p>後端 `GET /counter/ux-stats`（{@link UxStats}）を画面の行へ直す純関数だけを置く。JSX は並べるだけ（並行窓口の作法⑦）。</p>
 * <ul>
 *   <li>頁の番号は声の頁（`counterPageVoice.ts`）と同じ。待機・未登録・オフライン・取消の面は客の時間ではないので滞在・離脱に出さない。</li>
 *   <li>🔴 サンプルが {@link UX_FEW_SAMPLES} 件未満の頁は「サンプル少」: 最慢・赤の判定に入れない（数件の偶然で改版を誤らない）。</li>
 *   <li>日別の記録の無い日（定休日）は 0 ではなく空白（null）。0 と描くと「その日は誰も完了しなかった」に読める。</li>
 * </ul>
 */

export interface UxPageStat {
  page: string;
  enters: number;
  sessions: number;
  medianMs?: number | null;
  p90Ms?: number | null;
  dwellSamples: number;
  timeouts: number;
  /** その頁での取消の全部（客・係員・差し替え）。内訳は resends と notMe */
  cancels: number;
  /** うち係員が同じ伝票を送り直した分。旧い後端は持たない → 内訳なしとして扱う */
  resends?: number | null;
  /** うち客の「私ではありません」。旧い後端は持たない */
  notMe?: number | null;
}

/** 後端 `CounterUxEventRepository.PhaseStat` の写し。visit=FIRST は「初めて・顧客が付かなかった受付」 */
export interface UxPhaseStat {
  visit: 'ALL' | 'FIRST' | 'RETURN';
  sessions: number;
  toOkMedianMs?: number | null;
  toOkP90Ms?: number | null;
  readMedianMs?: number | null;
  readP90Ms?: number | null;
  waitMedianMs?: number | null;
  waitP90Ms?: number | null;
  waitSamples: number;
}

export interface UxControlStat {
  page: string;
  control: string;
  taps: number;
  backs: number;
  calls: number;
  edits: number;
  blocks: number;
}

export interface UxTrendPoint {
  bucket?: string | null;
  sessions: number;
  completed: number;
  /** 完了しなかった受付の全部（客・係員・差し替え） */
  dropped: number;
  medianTotalMs?: number | null;
  /** うち客の側（時間切れ・「私ではありません」）。旧い後端は持たない → dropped をそのまま使う */
  customerDropped?: number | null;
  /** うち係員が同じ伝票を送り直した分。旧い後端は持たない */
  resent?: number | null;
}

export interface UxStats {
  from: string;
  to: string;
  includeTest: boolean;
  pages: UxPageStat[];
  controls: UxControlStat[];
  daily: UxTrendPoint[];
  weekly: UxTrendPoint[];
  total?: UxTrendPoint | null;
  /** 完了しなかった受付の来源 × 止まった頁（D1）。旧い後端は持たない → 空として扱う */
  restarts?: UxRestartStat[] | null;
  /** 日ごとの口コミのお願い（④b-2）。旧い後端は持たない → 空として扱う */
  reviewDaily?: UxReviewDay[] | null;
  /** 明細を確認した受付の 3 つの時間（大王 12-21）。旧い後端は持たない → 明細の頁は 1 行のまま */
  phases?: UxPhaseStat[] | null;
}

/** 後端 `CounterUxEventRepository.ReviewDay` の写し */
export interface UxReviewDay {
  day: string;
  fullShown: number;
  smallShown: number;
  smallTaps: number;
  bigClosed: number;
}

/**
 * 口コミのお願いの表（④b-2）。新しい日が上・期間の合計つき。
 * 「見せた数」＝大きい画面＋角の小さい QR（週の転化率の分母。分子の口コミ件数は Google 側で人が見る）。
 */
export function uxReviewTable(rows: UxReviewDay[] | null | undefined): {
  rows: (UxReviewDay & { shown: number })[];
  total: { fullShown: number; smallShown: number; smallTaps: number; bigClosed: number; shown: number };
} {
  const list = (rows ?? []).map(r => ({ ...r, shown: r.fullShown + r.smallShown }))
    .sort((a, b) => b.day.localeCompare(a.day));
  const total = list.reduce((t, r) => ({
    fullShown: t.fullShown + r.fullShown, smallShown: t.smallShown + r.smallShown,
    smallTaps: t.smallTaps + r.smallTaps, bigClosed: t.bigClosed + r.bigClosed, shown: t.shown + r.shown,
  }), { fullShown: 0, smallShown: 0, smallTaps: 0, bigClosed: 0, shown: 0 });
  return { rows: list, total };
}

/** 後端 `CounterUxEventRepository.RestartStat` の写し */
export interface UxRestartStat {
  source: string;
  step: string;
  sessions: number;
}

export interface UxVersionSeen {
  appVersion: string;
  firstSeen: string;
  lastSeen: string;
  sessions: number;
}

export interface UxRange { from: string; to: string }

/** これ未満の頁は「サンプル少」（草稿の口径） */
export const UX_FEW_SAMPLES = 20;
/** 止められた回数がこれ以上の欄は赤 */
export const UX_HOT_BLOCKS = 50;
/** 前後比較で「遅くなった」とする差 */
export const UX_SLOWER_SEC = 1;
export const UX_SLOWER_DROP_PT = 0.2;

/** 数え方を変えた日（大王 2026-12-21）。看板の注記に出す —— これより前に撮った画面とは数字が合わない */
export const UX_METHOD_CHANGED_ON = '2026-12-22';

/** 客の時間ではない面（滞在・離脱・前後比較に出さない） */
const NON_CUSTOMER = new Set(['idle', 'unregistered', 'offline', 'cancelled']);

/** 画面の順（受付の流れ）と名前。番号は声の頁と同じ */
const PAGES: Array<[string, string]> = [
  ['p03', '証明書を置く'],
  ['p03_staff', '係員を待つ'],
  ['p04', '読み取り中'],
  ['p05', '読み取れない'],
  ['p06', '係員を呼んだ'],
  ['p07', 'カメラが使えない'],
  ['p08', '係員が確認中'],
  ['p09', '内容の確認'],
  ['p10', '未入力あり'],
  ['p11_name', '修正 お名前'],
  ['p11_address', '修正 住所'],
  ['p11_phone', '修正 電話'],
  ['p11_age', '修正 年齢'],
  ['p12', '車両の選択'],
  ['p13', '読み直し'],
  ['p14', '本人ではない'],
  ['p15_company', '会社名の確認'],
  ['p15_company_wait', '会社 係員待ち'],
  ['p15', '法人の担当者'],
  ['quick', '法人の簡易確認'],
  ['p16', '署名'],
  ['p17', '明細の確認'],
  ['p17_after', '確認後の待ち'],   // 平板の頁ではない: 明細の頁を後端の phases で 2 つに分けた後ろ半分
  ['p18', '完了'],
  ['s0', '販売 明細待ち'],
  ['s1', '販売 明細'],
  ['s2', '販売 署名'],
  // 段と画面が切り替わる一瞬の頁
  ['step_identity', '切替（証明書）'],
  ['step_profile', '切替（確認）'],
  ['step_done', '切替（完了）'],
  ['idle', '待機中'],
  ['unregistered', '端末が未登録'],
  ['offline', '通信が切れた'],
  ['cancelled', '取消の画面'],
];
const PAGE_LABEL = new Map(PAGES);
const PAGE_ORDER = new Map(PAGES.map(([p], i) => [p, i]));

export function uxPageLabel(page: string): string {
  return PAGE_LABEL.get(page) ?? page;
}

/** 看板に出す頁の番号（P03・P11・S1）。番号の無い頁（待機など）は空 */
export function uxPageCode(page: string): string {
  return /^[ps][0-9]+/.exec(page)?.[0].toUpperCase() ?? '';
}

/** 番号＋名前（番号の無い頁は名前だけ） */
export function uxPageName(page: string): string {
  return [uxPageCode(page), uxPageLabel(page)].filter(Boolean).join(' ');
}

function pageOrder(page: string): number {
  return PAGE_ORDER.get(page) ?? 900;
}

function byFlow(a: string, b: string): number {
  return pageOrder(a) - pageOrder(b) || a.localeCompare(b);
}

/** 控件（testid から `counter-` を外した名・直した欄の名）の日本語。知らない名は機械の名のまま */
export const UX_CONTROL_LABEL: Readonly<Record<string, string>> = {
  name: 'お名前',
  address: '住所',
  phone: '電話番号',
  plate: '車両（車牌）',
  age: '年齢',
  company_phone: '会社の電話',
  'scan-no-id': '「証明書がない」',
  'sale-ask-staff': '販売 係員を呼ぶ',
  'phone-back': '電話 戻る',
  'phone-skip': '電話 とばす',
  'plate-skip': '車両 とばす',
  'plate-done': '車両 決定',
  'plate-not-mine': '車両 自分のではない',
  'sign-clear': '署名 消す',
  'sign-undo': '署名 1 画戻す',
  'edit-save': '修正を保存',
  'edit-cancel': '修正をやめる',
  'not-me-ask': '「私ではありません」',
  'rescan-ask': '「もう一度読む」',
  'address-choose-new': '住所 新しく選ぶ',
  'address-remind-later': '住所 あとで',
  'idexit-reuse': '前回の証明書を使う',
  'profile-next-time': '次回にする',
  'contact-save': '担当者を保存',
  'contact-pick-new': '担当者 新しく',
  'camera-no-api': 'カメラ失敗 使えないブラウザ',
  'camera-denied': 'カメラ失敗 許可なし',
  'camera-busy': 'カメラ失敗 他が使用中',
  'camera-no-scanner': 'カメラ失敗 スキャナなし',
  'camera-unplugged': 'カメラ失敗 抜かれた',
  'camera-portrait': 'カメラ失敗 縦向き',
  'camera-open-failed': 'カメラ失敗 その他',
  'camera-no-picture': 'カメラ失敗 絵が来ない',
  'camera-open-timeout': 'カメラ失敗 応答なし',
  // 大王 12-21「编号换成名字」: 本番で実際に記録の在る物に名前を付ける（〜表示＝押した数ではなく出した数）
  'scan-read': '「読み取る」',
  'scan-frame': 'カメラの枠',
  'scan-retry-first': '読み直し 1 回目',
  'scan-retry-second': '読み直し 2 回目',
  'scan-retry-third': '読み直し 3 回目以降',
  'profile-ok': '内容の確認「はい」',
  'profile-not-me': '「私ではありません」',
  'profile-rescan': '「もう一度読む」',
  'not-me-confirm': '私ではありません 確定',
  'not-me-back': '私ではありません 戻る',
  'rescan-yes': 'もう一度読む はい',
  'rescan-no': 'もう一度読む いいえ',
  'row-phone-edit': '電話の行を開く',
  'row-address-edit': '住所の行を開く',
  'row-name-edit': 'お名前の行を開く',
  'row-age-edit': '年齢の行を開く',
  'row-plate-not-mine': '車両の行 自分のではない',
  'name-use-id': '証明書のお名前を使う',
  'phone-key': '電話 数字の鍵盤',
  'phone-prefix': '電話 090・080・070',
  'phone-key-back': '電話 1 字消す',
  'phone-done': '電話 決定',
  'phone-open-empty': '電話を開く（空欄）',
  'phone-open-prefilled': '電話を開く（番号あり）',
  'age-key': '年齢 数字の鍵盤',
  'age-key-back': '年齢 1 字消す',
  'company-yes': '会社名「はい」',
  'company-not-correct': '会社名 ちがう',
  'company-fix-self': '会社名 自分で直す',
  'company-form-kk': '会社名 株式会社を選ぶ',
  'company-edit-clear': '会社名 全部消す',
  'company-edit-back': '会社名 修正をやめる',
  'company-preview-yes': '会社名 直した名前で決定',
  'company-phone-edit': '会社の電話を直す',
  'company-check-phone-edit': '会社の電話を直す（確認の画面）',
  'sign-submit': '署名 決定',
  'sign-back': '署名 戻る',
  'sign-pen-chip': '署名 ペンで書く',
  'sign-show-example': '署名 書き方の例',
  'details-ok': '明細の「確認」',
  'details-back': '明細 戻る',
  'details-more': '明細 続きを見る',
  'receive-see-details': 'お受け取り「明細を見る」',
  'receive-back': '明細 お受け取り画面に戻る',
  'sale-ok': '販売 明細の「確認」',
  'drink-big-box': '特典 飲み物の大きい画面',
  'perk-item': '特典 品を選ぶ',
  'perk-new-item': '特典（新版）品を選ぶ',
  'perk-omakase': '特典 おまかせ',
  'perk-decline': '特典 いらない',
  'perk-new-decline': '特典（新版）いらない',
  'perk-band': '特典の帯',
  'perk-band-change': '特典 選び直す',
  'perk-back': '特典 戻る',
  'review-small-shown': '口コミ 小さい QR（表示）',
  'review-full-shown': '口コミ 大きい QR（表示）',
  'review-small': '口コミ 小さい QR',
  'review-big-close': '口コミ 閉じる',
  'price-notify-shown': '相場のお知らせ（表示）',
  'price-notify-switch': '相場のお知らせ 切替',
  'slot-shown': '明細待ちスロット（表示）',
  'slot-hidden': '明細待ちスロット（終了）',
  slot: '明細待ちスロット',
  'slot-see-details': '明細待ちスロット 明細を見る',
  'stand-video-play': '説明の動画 再生',
  'stand-video-tap': '説明の動画に触れた',
  'stand-video-skip': '説明の動画 とばす',
  'stand-video-again': '説明の動画 もう一度',
  'split-resign-go': '分けた伝票 次の署名へ',
  'split-drink-go': '分けた伝票 次へ',
  'voice-chip': '音声の切替',
  kind: '個人／法人',
  'test-scan-fail': 'テスト 読み取り失敗',
  'test-scan-returning': 'テスト 来たことのある客',
};

export function uxControlLabel(control: string): string {
  return UX_CONTROL_LABEL[control] ?? control;
}

const pct = (n: number, d: number): number => Math.round((n / d) * 1000) / 10;
const sec = (ms: number): number => Math.round(ms / 100) / 10;

export interface UxDwellRow {
  page: string;
  code: string;
  label: string;
  medianMs: number;
  p90Ms: number;
  samples: number;
  few: boolean;
  worst: boolean;
  medPct: number;
  p90Pct: number;
}

/**
 * 明細の頁を「見て押すまで」（p17）と「確認後の待ち」（p17_after）に分ける（大王 12-21）。
 * 分けないと、係員が印刷して持って行くまでの時間が「客が迷っている」に見える。
 */
function splitDetails(pages: UxPageStat[], phases: UxPhaseStat[] | null | undefined): UxPageStat[] {
  const all = phases?.find(p => p.visit === 'ALL');
  if (!all || all.sessions <= 0 || all.readMedianMs == null) return pages;
  return pages.flatMap<UxPageStat>(p => {
    if (p.page !== 'p17') return [p];
    const read = { ...p, medianMs: all.readMedianMs, p90Ms: all.readP90Ms, dwellSamples: all.sessions };
    if (all.waitSamples <= 0 || all.waitMedianMs == null) return [read];
    return [read, { page: 'p17_after', enters: 0, sessions: 0, medianMs: all.waitMedianMs, p90Ms: all.waitP90Ms,
      dwellSamples: all.waitSamples, timeouts: 0, cancels: 0 }];
  });
}

/** ① 頁ごとの滞在。尺は表の中の最大の P90 */
export function uxDwellRows(pages: UxPageStat[], sort: 'flow' | 'slow', phases?: UxPhaseStat[] | null): UxDwellRow[] {
  const src = splitDetails(pages, phases).filter(p => !NON_CUSTOMER.has(p.page) && p.dwellSamples > 0 && p.medianMs != null);
  const max = Math.max(1, ...src.map(p => p.p90Ms ?? p.medianMs ?? 0));
  let worst: string | null = null;
  let worstMs = -1;
  for (const p of src) {
    if (p.dwellSamples >= UX_FEW_SAMPLES && (p.medianMs ?? 0) > worstMs) { worstMs = p.medianMs ?? 0; worst = p.page; }
  }
  const rows = src.map<UxDwellRow>(p => {
    const med = p.medianMs ?? 0;
    const p90 = p.p90Ms ?? med;
    return {
      page: p.page, code: uxPageCode(p.page), label: uxPageLabel(p.page), medianMs: med, p90Ms: p90,
      samples: p.dwellSamples, few: p.dwellSamples < UX_FEW_SAMPLES, worst: p.page === worst,
      medPct: Math.round((med / max) * 1000) / 10, p90Pct: Math.round((p90 / max) * 1000) / 10,
    };
  });
  if (sort === 'slow') {
    return rows.sort((a, b) => (a.few === b.few ? b.medianMs - a.medianMs : a.few ? 1 : -1));
  }
  return rows.sort((a, b) => byFlow(a.page, b.page));
}

export interface UxDropRow {
  page: string;
  code: string;
  label: string;
  sessions: number;
  timeouts: number;
  cancels: number;
  notMe: number;
  resends: number;
  /** 送り直しを除く係員側の取消（取消のまま・差し替え・強制印刷） */
  staffCancels: number;
  /** 内訳を持つ後端か。false なら今までどおり取消を全部率に入れる */
  split: boolean;
  ratePct: number;
  timeoutPct: number;
  cancelPct: number;
  notMePct: number;
  staffPct: number;
  few: boolean;
}

const hasSplit = (p: UxPageStat): boolean => p.resends != null && p.notMe != null;
/** 客の側で終わった数（時間切れ・私ではありません）。内訳の無い後端は取消を全部含む */
const customerDrops = (p: UxPageStat): number => p.timeouts + (hasSplit(p) ? p.notMe ?? 0 : p.cancels);

/** ② 頁ごとの離脱。その頁に入った受付のうち、そこで客の側が終わった割合。係員の送り直し・取消は別に持つ（大王 12-21） */
export function uxDropRows(pages: UxPageStat[]): UxDropRow[] {
  return pages
    .filter(p => !NON_CUSTOMER.has(p.page) && p.page !== 'p18' && p.sessions > 0)
    .sort((a, b) => byFlow(a.page, b.page))
    .map(p => {
      const split = hasSplit(p);
      const notMe = p.notMe ?? 0;
      const resends = p.resends ?? 0;
      const staff = split ? Math.max(0, p.cancels - notMe) : 0;
      return {
        page: p.page, code: uxPageCode(p.page), label: uxPageLabel(p.page), sessions: p.sessions,
        timeouts: p.timeouts, cancels: p.cancels, notMe, resends, staffCancels: Math.max(0, staff - resends), split,
        ratePct: pct(customerDrops(p), p.sessions),
        timeoutPct: pct(p.timeouts, p.sessions), cancelPct: pct(p.cancels, p.sessions),
        notMePct: pct(notMe, p.sessions), staffPct: pct(staff, p.sessions),
        few: p.sessions < UX_FEW_SAMPLES,
      };
    });
}

export interface UxPhaseCell { medianMs: number; p90Ms: number }

export interface UxPhaseTable {
  first: number;
  back: number;
  firstFew: boolean;
  backFew: boolean;
  rows: Array<{ key: 'toOk' | 'read' | 'wait'; label: string; first: UxPhaseCell | null; back: UxPhaseCell | null }>;
}

/** ③ 初めての客と来たことのある客の 3 つの時間。確認した受付が無ければ null（区画ごと出さない） */
export function uxPhaseTable(phases: UxPhaseStat[] | null | undefined): UxPhaseTable | null {
  const f = phases?.find(p => p.visit === 'FIRST');
  const b = phases?.find(p => p.visit === 'RETURN');
  if (!f && !b) return null;
  const cell = (m?: number | null, p?: number | null): UxPhaseCell | null => (m == null ? null : { medianMs: m, p90Ms: p ?? m });
  return {
    first: f?.sessions ?? 0,
    back: b?.sessions ?? 0,
    firstFew: (f?.sessions ?? 0) < UX_FEW_SAMPLES,
    backFew: (b?.sessions ?? 0) < UX_FEW_SAMPLES,
    rows: [
      { key: 'toOk', label: '受付開始から確認まで', first: cell(f?.toOkMedianMs, f?.toOkP90Ms), back: cell(b?.toOkMedianMs, b?.toOkP90Ms) },
      { key: 'read', label: uxPageLabel('p17'), first: cell(f?.readMedianMs, f?.readP90Ms), back: cell(b?.readMedianMs, b?.readP90Ms) },
      { key: 'wait', label: uxPageLabel('p17_after'), first: cell(f?.waitMedianMs, f?.waitP90Ms), back: cell(b?.waitMedianMs, b?.waitP90Ms) },
    ],
  };
}

export interface UxControlRow {
  page: string;
  pageCode: string;
  pageLabel: string;
  control: string;
  label: string;
  taps: number;
  edits: number;
  blocks: number;
  perSession: number | null;
  hot: boolean;
}

/** ③ 控件の順位。押した＝TAP＋戻る＋呼出（戻る・呼出は釦の名で別の行になる） */
export function uxControlRows(controls: UxControlStat[], pageFilter: string, totalSessions: number): UxControlRow[] {
  return controls
    .filter(c => !pageFilter || c.page === pageFilter)
    .map<UxControlRow>(c => {
      const taps = c.taps + c.backs + c.calls;
      return {
        page: c.page, pageCode: uxPageCode(c.page), pageLabel: uxPageLabel(c.page), control: c.control,
        label: uxControlLabel(c.control), taps, edits: c.edits, blocks: c.blocks,
        perSession: totalSessions > 0 ? Math.round(((taps + c.edits + c.blocks) / totalSessions) * 100) / 100 : null,
        hot: c.blocks >= UX_HOT_BLOCKS,
      };
    })
    .sort((a, b) => (b.blocks * 10 + b.edits + b.taps / 10) - (a.blocks * 10 + a.edits + a.taps / 10)
      || byFlow(a.page, b.page) || a.control.localeCompare(b.control));
}

export interface UxSummary {
  completed: number;
  completedDeltaPct: number | null;
  prevCompleted: number | null;
  medianSec: number | null;
  medianDeltaSec: number | null;
  prevMedianSec: number | null;
  dropPct: number | null;
  dropDeltaPt: number | null;
  prevDropPct: number | null;
  /** 係員が同じ伝票を送り直した数・そのほかの係員側の取消。離脱には数えない。旧い後端は null */
  resent: number | null;
  staffCancelled: number | null;
  calls: number;
  noId: number;
  staffCalls: number;
}

function totalOf(s: UxStats | null | undefined): UxTrendPoint {
  return s?.total ?? { sessions: 0, completed: 0, dropped: 0 };
}

const customerDropped = (p: UxTrendPoint): number => p.customerDropped ?? p.dropped;

/** 要約の 4 枚。前の期間（同じ長さ）と比べる。前が無ければ差は null */
export function uxSummary(cur: UxStats, prev: UxStats | null): UxSummary {
  const t = totalOf(cur);
  const p = prev ? totalOf(prev) : null;
  const medianSec = t.medianTotalMs != null ? sec(t.medianTotalMs) : null;
  const prevMedianSec = p?.medianTotalMs != null ? sec(p.medianTotalMs) : null;
  const dropPct = t.sessions > 0 ? pct(customerDropped(t), t.sessions) : null;
  const prevDropPct = p && p.sessions > 0 ? pct(customerDropped(p), p.sessions) : null;
  let noId = 0;
  let staffCalls = 0;
  for (const c of cur.controls) {
    if (c.calls <= 0) continue;
    if (/(^|-)no-id$/.test(c.control)) noId += c.calls;
    else staffCalls += c.calls;
  }
  return {
    completed: t.completed,
    prevCompleted: p ? p.completed : null,
    completedDeltaPct: p && p.completed > 0 ? Math.round(((t.completed - p.completed) / p.completed) * 100) : null,
    medianSec,
    prevMedianSec,
    medianDeltaSec: medianSec != null && prevMedianSec != null ? Math.round((medianSec - prevMedianSec) * 10) / 10 : null,
    dropPct,
    prevDropPct,
    dropDeltaPt: dropPct != null && prevDropPct != null ? Math.round((dropPct - prevDropPct) * 10) / 10 : null,
    resent: t.resent ?? null,
    staffCancelled: t.resent != null && t.customerDropped != null ? Math.max(0, t.dropped - t.customerDropped - t.resent) : null,
    calls: noId + staffCalls,
    noId,
    staffCalls,
  };
}

/** 'YYYY-MM-DD' に n 日足す（時区に依らない暦の計算） */
export function uxAddDays(day: string, n: number): string {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 直近 N 日（今日を含む） */
export function uxRangePreset(days: number, today: string): UxRange {
  return { from: uxAddDays(today, -(days - 1)), to: today };
}

/** 同じ長さの直前の期間（要約の比較用） */
export function uxPreviousRange(from: string, to: string): UxRange {
  const len = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return { from: uxAddDays(from, -len), to: uxAddDays(from, -1) };
}

export interface UxDay { date: string; point: UxTrendPoint | null }

/** 日別を期間の全日へ広げる。記録の無い日は point=null（空白で描く） */
export function uxFillDays(from: string, to: string, daily: UxTrendPoint[]): UxDay[] {
  const by = new Map(daily.filter(d => d.bucket).map(d => [String(d.bucket).slice(0, 10), d]));
  const out: UxDay[] = [];
  for (let d = from; d <= to && out.length < 400; d = uxAddDays(d, 1)) out.push({ date: d, point: by.get(d) ?? null });
  return out;
}

export type UxTrendMetric = 'done' | 'med' | 'leave';

export function uxTrendValue(p: UxTrendPoint | null | undefined, metric: UxTrendMetric): number | null {
  if (!p || p.sessions <= 0) return null;
  if (metric === 'done') return p.completed;
  if (metric === 'med') return p.medianTotalMs != null ? sec(p.medianTotalMs) : null;
  return pct(customerDropped(p), p.sessions);
}

/** 線を切る区間（null で途切れる連続した添字の並び） */
export function uxTrendSegments(values: Array<number | null>): number[][] {
  const segs: number[][] = [];
  let cur: number[] = [];
  values.forEach((v, i) => {
    if (v == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(i);
  });
  if (cur.length) segs.push(cur);
  return segs;
}

/** 版の名 `b<yyyy-mm-dd>.<HHMM>.g<sha>` を「10/18 02:35（c60b00b）」へ。形が違えばそのまま */
export function uxVersionLabel(v: string): string {
  const m = /^b(\d{4})-(\d{2})-(\d{2})\.(\d{2})(\d{2})\.g([0-9a-z.]+)$/.exec(v);
  if (!m) return v;
  return `${m[2]}/${m[3]} ${m[4]}:${m[5]}（${m[6].replace(/\./g, '')}）`;
}

function isReleaseVersion(v: string): boolean {
  return v !== 'dev' && v !== 'unknown';
}

/** 推移の縦線（本番更新日）。期間内に初めて見えた版だけ・同じ日は 1 本 */
export function uxReleaseMarks(versions: UxVersionSeen[], from: string, to: string): Array<{ date: string; label: string }> {
  const seen = new Map<string, string>();
  for (const v of [...versions].sort((a, b) => a.firstSeen.localeCompare(b.firstSeen))) {
    const d = v.firstSeen.slice(0, 10);
    if (!isReleaseVersion(v.appVersion) || d < from || d > to || seen.has(d)) continue;
    seen.set(d, uxVersionLabel(v.appVersion));
  }
  return Array.from(seen, ([date, label]) => ({ date, label }));
}

/** 前後比較に選べる版（新しい順・dev／unknown を除く） */
export function uxComparableVersions(versions: UxVersionSeen[]): UxVersionSeen[] {
  return versions.filter(v => isReleaseVersion(v.appVersion))
    .sort((a, b) => b.firstSeen.localeCompare(a.firstSeen));
}

/** 更新の前 N 日（更新日の前日まで）と後 N 日（更新日から） */
export function uxCompareWindows(firstSeen: string, n: number): { before: UxRange; after: UxRange } {
  const d = firstSeen.slice(0, 10);
  return {
    before: { from: uxAddDays(d, -n), to: uxAddDays(d, -1) },
    after: { from: d, to: uxAddDays(d, n - 1) },
  };
}

export interface UxCompareRow {
  page: string;
  code: string;
  label: string;
  beforeSec: number | null;
  afterSec: number | null;
  deltaSec: number | null;
  beforeDropPct: number | null;
  afterDropPct: number | null;
  deltaPt: number | null;
  few: boolean;
  bad: boolean;
}

/** ⑤ 更新の前後。遅くなった（中央値 +1 秒）か離脱が増えた（+0.2pt）頁を赤。サンプル少は判定しない */
export function uxCompareRows(before: UxStats, after: UxStats): UxCompareRow[] {
  const b = new Map(splitDetails(before.pages, before.phases).map(p => [p.page, p]));
  const a = new Map(splitDetails(after.pages, after.phases).map(p => [p.page, p]));
  const names = Array.from(new Set([...b.keys(), ...a.keys()]))
    .filter(p => !NON_CUSTOMER.has(p) && p !== 'p18')
    .sort(byFlow);
  return names.map<UxCompareRow>(page => {
    const x = b.get(page);
    const y = a.get(page);
    const beforeSec = x?.medianMs != null ? sec(x.medianMs) : null;
    const afterSec = y?.medianMs != null ? sec(y.medianMs) : null;
    const beforeDropPct = x && x.sessions > 0 ? pct(customerDrops(x), x.sessions) : null;
    const afterDropPct = y && y.sessions > 0 ? pct(customerDrops(y), y.sessions) : null;
    const deltaSec = beforeSec != null && afterSec != null ? Math.round((afterSec - beforeSec) * 10) / 10 : null;
    const deltaPt = beforeDropPct != null && afterDropPct != null ? Math.round((afterDropPct - beforeDropPct) * 10) / 10 : null;
    const few = (x?.dwellSamples ?? 0) < UX_FEW_SAMPLES || (y?.dwellSamples ?? 0) < UX_FEW_SAMPLES;
    const bad = !few && ((deltaSec ?? 0) >= UX_SLOWER_SEC || (deltaPt ?? 0) >= UX_SLOWER_DROP_PT);
    return { page, code: uxPageCode(page), label: uxPageLabel(page), beforeSec, afterSec, deltaSec,
      beforeDropPct, afterDropPct, deltaPt, few, bad };
  });
}

/* ---------- D1「なぜやり直したか」（/evolve v1・大王 11-02 Q1） ---------- */

/** 止まった頁の列。並びは受付の流れどおり（§7.2d-2：署名が明細より先）。どれにも当たらない値は「その他」の列へ */
export const UX_RESTART_STEPS = ['IDENTITY', 'PROFILE', 'SIGNATURE', 'DETAILS'] as const;
const STEP_LABEL: Record<string, string> = {
  IDENTITY: '証明書', PROFILE: '確認', DETAILS: '明細', SIGNATURE: '署名',
};
/** 鍵は後端 CounterUxEventRepository.RESTART_SOURCE の THEN の語と同じ集合（CounterCancelSourceFrontEndParityTest が突き合わせる） */
const SOURCE_LABEL: Record<string, string> = {
  PC_CANCEL_STRIP: 'PC 受付帯の「キャンセル」',
  PC_CANCEL_ZONE: 'PC 開単の「取消」',
  RESEND: '同じ伝票で送り直し',
  RESTART: '読み直し（やり直し）',
  NOT_ME: 'お客様「私ではありません」',
  FORCED_PRINT: 'iPad を待たずに印刷',
  FORCE_RELEASE: '端末の強制解放',
  REPLACED: '法人の簡易受付へ切替',
  PC_SWITCH: '取り消さずに別のお客様へ切替',
  EXPIRED: '放置で期限切れ',
  UNKNOWN: '記録なし（11 月以前）',
  OTHER: 'その他',
};

export function uxRestartStepLabel(step: string): string {
  return STEP_LABEL[step] ?? 'その他';
}

export function uxRestartSourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? source;
}

export interface UxRestartRow {
  source: string;
  label: string;
  /** UX_RESTART_STEPS の順。最後の 1 つは「その他の頁」 */
  byStep: number[];
  total: number;
}

export interface UxRestartTable {
  rows: UxRestartRow[];
  /** 列ごとの合計（byStep と同じ並び） */
  stepTotals: number[];
  total: number;
  /** 来源がわかった割合（UNKNOWN 以外 ÷ 全体）。0 件なら null。目標 95% */
  knownPct: number | null;
}

/** 来源ごとに 1 行。多い順、同数は来源の語順。0 件の来源は出さない */
export function uxRestartTable(stats: UxRestartStat[] | null | undefined): UxRestartTable {
  const width = UX_RESTART_STEPS.length + 1;
  const bySource = new Map<string, number[]>();
  for (const r of stats ?? []) {
    if (!r || r.sessions <= 0) continue;
    const row = bySource.get(r.source) ?? new Array<number>(width).fill(0);
    const i = (UX_RESTART_STEPS as readonly string[]).indexOf(r.step);
    row[i < 0 ? width - 1 : i] += r.sessions;
    bySource.set(r.source, row);
  }
  const rows = [...bySource.entries()]
    .map(([source, byStep]) => ({ source, label: uxRestartSourceLabel(source), byStep, total: byStep.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total || a.source.localeCompare(b.source));
  const stepTotals = new Array<number>(width).fill(0);
  for (const r of rows) r.byStep.forEach((n, i) => { stepTotals[i] += n; });
  const total = rows.reduce((a, r) => a + r.total, 0);
  const unknown = bySource.get('UNKNOWN')?.reduce((a, b) => a + b, 0) ?? 0;
  return { rows, stepTotals, total, knownPct: total ? Math.round(((total - unknown) / total) * 1000) / 10 : null };
}

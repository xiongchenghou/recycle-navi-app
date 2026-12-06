/**
 * 現金日結（新）の後端契約 v1 の型（1.4 作成: docs/claude-coordination/handoff/CASH-API-CONTRACT-20261007.md）。
 * 🔴 契約の形（路径・字段・错误码）を変えるときは 1.4 と版を上げる。ここだけ先に変えない。
 * 金種のキーは既存と同じ（yen2000 は廃止＝送ると 422）。値は枚数（整数 ≥ 0、未入力は省略可）。
 */
export type CashDenomKey =
  | 'yen10000' | 'yen5000' | 'yen1000' | 'yen500' | 'yen100' | 'yen50' | 'yen10' | 'yen5' | 'yen1';

export type CashDenoms = Partial<Record<CashDenomKey, number>>;

/** B. 初期資金（手入力）。EMPTY＝手填なし（開始残高は 0・画面は「入力してください」） */
export interface CashOpening {
  amount: number;
  source: 'MANUAL' | 'EMPTY';
  hasDenominations: boolean;
  denominations?: CashDenoms;
  notes?: string;
  setBy?: string;
  setAt?: string;
  /** 前回実測。式には入れない・参考表示だけ（出さなくてよい） */
  referenceCarried?: number | null;
  /** 前回の結算（この日より前で最も近い結算の日）。無ければ来ない */
  referenceCarriedDate?: string | null;
  /** 前回の結算の ④ の枚数。枚数の合計が実測合計と合う行だけ来る（面額の無い旧行は来ない）。式には入れない */
  referenceCarriedDenominations?: CashDenoms;
  /** 手で決めた時の「前回の結算の残り」とその日。今の referenceCarried と違えば、決めた後に前の日が変わった（v3「この金額にする」） */
  carriedAtSet?: number | null;
  carriedFromAtSet?: string | null;
}

export interface CashOpeningRequest {
  date: string;
  denominations?: CashDenoms;
  /** 面額が無いときの合計のみ（旧形式）。面額があればサーバが面額から計算して上書きする */
  amount?: number;
  notes?: string;
}

/** C. 現金補充（今日の累計）。流水の delta／amount は負もある（改小） */
export interface ReplenishRow {
  id: number | string;
  time: string;
  operator: string;
  delta: CashDenoms;
  amount: number;
  /** メモ（開単頁で書いたもの・省略時「現金補充」）。古いサーバは返さない */
  notes?: string | null;
  /** この行の訂正の履歴（古い順・v3）。古いサーバは返さない */
  history?: ReplenishEdit[];
  /** 記録の種類（草稿 v3・V168）。旧い記録は枚数の符号から後端が読む。古いサーバは返さない */
  kind?: ReplenishKind;
  /** 記録の行（面額×入れる/取り出す×枚数）。消した行も deleted で残る。line は行の番号（変わらない） */
  lines?: ReplenishLine[];
}

/** ② の記録の種類（草稿 v3）: 入れる／取り出す／両替 */
export type ReplenishKind = 'IN' | 'OUT' | 'EXCHANGE';

export interface ReplenishLine {
  line: number;
  denomination: CashDenomKey;
  direction: 'IN' | 'OUT';
  /** 枚数（> 0） */
  count: number;
  deleted: boolean;
  deletedAt: string | null;
  deletedBy: string | null;
}

/** ② の変更 1 件（草稿 v3「今日の変更」の取り消す）。id は監査の id（取り消すときに送る） */
export interface ReplenishChange {
  id: number;
  at: string | null;
  by: string | null;
  depositId: number | null;
  amount: number | null;
  type: 'ADD' | 'DELETE' | 'RESTORE' | 'LINE_EDIT' | 'LINE_DELETE' | 'LINE_RESTORE' | 'EDIT';
  line: number | null;
  /** 行の枚数の前後（LINE_*） */
  from: number | null;
  to: number | null;
  reason: string | null;
  /** 取り消し済み（取り消すで戻した・または後で手で戻した） */
  undone: boolean;
  /** いま「取り消す」を出す */
  undoable: boolean;
  /** これ自体が別の変更の取り消し（その変更の id） */
  undoOf: number | null;
}

/** 補充 1 行の訂正（v3）。before/after が null＝旧ページの訂正（枚数の前後が記録されていない） */
export interface ReplenishEdit {
  at: string | null;
  by: string | null;
  amount: number | null;
  beforeAmount: number | null;
  before: CashDenoms | null;
  after: CashDenoms | null;
  reason: string | null;
}

/** 取り消された補充の痕跡。delta が null＝面額を書く前の旧い記録（金額だけ見せる・推測しない） */
export interface CancelledReplenishRow {
  id: number | string;
  time: string | null;
  operator: string | null;
  delta: CashDenoms | null;
  amount: number;
  cancelledAt: string | null;
  cancelledBy: string | null;
  /** いま隠れていて戻せる（V167）。V167 より前に物理削除した取消・旧い後端は無し＝戻せない */
  restorable?: boolean;
  /** 取消の理由（v3 以降の取消だけ） */
  reason?: string | null;
}

export interface ReplenishToday {
  date: string;
  /** その日の累計の世代（比較用） */
  version: number;
  totals: CashDenoms;
  totalAmount: number;
  rows: ReplenishRow[];
  /** 取り消された補充（新しい順）。古いサーバは返さない */
  cancelled?: CancelledReplenishRow[];
  /** 面額ごとの入れた枚数・取り出した枚数（草稿 v3「入 N・出 M」）。古いサーバは返さない */
  inTotals?: CashDenoms;
  outTotals?: CashDenoms;
  /** 累計が負の面額（止めない・赤で知らせる） */
  negative?: CashDenomKey[];
  /** ② の変更（新しい順・取り消すつき） */
  changes?: ReplenishChange[];
}

export type ReplenishRequest = {
  date: string;
  /** 「いまの総枚数を target にする」（旧来の ② の「＋」） */
  target: CashDenoms;
  idempotencyKey: string;
  baseVersion?: number;
} | {
  date: string;
  /** 「＋ 補充する」（v3）: 入れた枚数（増分）を 1 行で足す。精算頁 ② と開単頁の「現金補充」の共通の入口 */
  add: CashDenoms;
  notes?: string;
  idempotencyKey: string;
} | ReplenishRecordRequest;

/** 「記録を追加」（草稿 v3）: 入れる＝in・取り出す＝out・両替＝両方。理由は任意 */
export interface ReplenishRecordRequest {
  date: string;
  kind: ReplenishKind;
  in?: CashDenoms;
  out?: CashDenoms;
  reason?: string;
  idempotencyKey: string;
}

/** 「決算後に修正あり」の明細 1 件（v3） */
export interface PostCloseItem {
  at: string | null;
  by: string | null;
  kind: 'LEDGER_CANCEL' | 'LEDGER_AMOUNT' | 'LEDGER_MOVE' | 'LEDGER_AFTER_CHANGE' | 'REPLENISH_ADD' | 'REPLENISH_EDIT' | 'REPLENISH_DELETE' | 'REPLENISH_RESTORE' | 'OPENING';
  amount: number | null;
  reason: string | null;
}

/** 今日の変更（v3 ⑥）の 1 件。GET /cash/changes。金額は円・あるべき残高に効かない／記録から言えない行は expectedDelta=null */
export type DayChangeArea = 'OPENING' | 'REPLENISH' | 'LEDGER' | 'EXPENSE' | 'SETTLE';
export type DayChangeKind =
  | 'OPENING_SET' | 'OPENING_EDIT' | 'OPENING_CLEAR'
  | 'REPLENISH_ADD' | 'REPLENISH_EDIT' | 'REPLENISH_DELETE' | 'REPLENISH_RESTORE'
  | 'LEDGER_CANCEL' | 'LEDGER_ADD' | 'LEDGER_AMOUNT' | 'LEDGER_MOVE_OUT' | 'LEDGER_MOVE_IN' | 'LEDGER_AFTER_CHANGE'
  | 'EXPENSE_EDIT' | 'EXPENSE_DELETE' | 'EXPENSE_MOVE_OUT' | 'EXPENSE_MOVE_IN'
  | 'SETTLE' | 'RESETTLE';
export interface DayChangeItem {
  at: string | null;
  by: string | null;
  area: DayChangeArea;
  kind: DayChangeKind;
  removal: boolean;
  before: number | null;
  after: number | null;
  amount: number | null;
  /** 精算・入れ直しの差額 */
  difference: number | null;
  expectedDelta: number | null;
  slipNo: string | null;
  /** 経費の摘要（無ければ科目） */
  label: string | null;
  reason: string | null;
  /** 最初の精算より後 */
  afterClose: boolean;
  /** 別の日へ移した行の相手の日（YYYY-MM-DD・第 7 批）。旧サーバ・ほかの種類は無し */
  otherDate?: string | null;
}
export interface DayChanges { closedAt: string | null; afterCloseCount: number; items: DayChangeItem[] }

/** D. 下書き（日付ごと・16KB 以内） */
export interface SettlementDraft {
  date: string;
  payload: Record<string, unknown>;
  updatedAt: string;
  updatedBy: string;
}

export interface SettlementDraftSaved {
  updatedAt: string;
  updatedBy: string;
}

/** E. 結算（既存 POST /cash/count の拡張） */
export interface CashCountRequest {
  countDate: string;
  denominations?: CashDenoms;
  countedTotal: number;
  notes?: string;
  closedBy?: string;
  /** 画面が見ていた「本来あるはずの額」。サーバの再計算と違えば 409 EXPECTED_CHANGED */
  expectedTotalSeen?: number;
}

/** B2. ③ 今日の買取で払った現金（現金記入の行）。total は summary.purchaseSpent と一致・買掛の現金支払は含まない */
export interface CashSpentRow {
  ledgerId: number;
  slipId: number;
  slipNo: number;
  time: string;
  customerName: string;
  /** 伝票の顧客 id。顧客の無い伝票は null、旧サーバは送らない（undefined）。客をまとめるときはこれを先に見る（同名の別人を 1 人にしない） */
  customerId?: number | null;
  /** 先頭 2 品名＋「他N」 */
  itemsSummary: string;
  operatorName: string;
  paymentMethod: string;
  /** 出納帳の記入額＝伝票合計 */
  ledgerAmount: number;
  /** 印紙代の差し引き（0 または 200）。🔴 判定は束の合計でサーバがする（5 万以上の束は第 1 伝票の行にだけ 200）。画面は判定も引き算もしない */
  stampDeduction: number;
  /** 実付額（＝ ledgerAmount − stampDeduction）。大王裁定 A（2026-10-07）: ③ と日結の式はこの額 */
  amount: number;
  /** 続き伝票の束 */
  bundle?: { headSlipId: number; size: number; bundleTotal: number };
  /** 疑似同一取引の印（表示だけ）。同じ客・同じ日に続きで連ねていない別伝票があり、1 回の取引なら印紙の回数が変わる */
  suspectedSameTransaction?: { bundles: number; total: number };
}

export interface CashSpentRows {
  date: string;
  /** 実付額の合計（伝票合計 − 印紙代）。summary.purchaseSpent と一致するのは v2 の日だけ —— v3 の purchaseSpent は伝票合計で、差は summary.stampDeductionTotal */
  total: number;
  stampDeductionTotal: number;
  rows: CashSpentRow[];
}

/** E2. summary.closed — その日に daily_cash_counts があるときだけ（新ページは「決算済み／重新输入」をこれで判断する） */
export interface CashClosed {
  closedAt: string;
  closedBy: string;
  countedTotal: number;
  denominations?: CashDenoms;
  notes?: string;
  /** 1＝旧式／2＝実付額（印紙を引いた後）で組んだ日／3＝伝票合計で組み、印紙代は決算時に取り出す（大王 2026-10-18） */
  formulaVersion: 1 | 2 | 3;
  components: { opening: number; midDeposits: number; purchaseSpent: number; expected: number; difference: number };
  /** v3 で決算した日だけ: 決算した時の印紙代と、STEP 1（取り出した）の記録（取り出していなければ takenBy は null） */
  stamp?: { total: number; count: number; takenBy: string | null; takenAt: string | null };
}

/** v3 ④ STEP 1「印紙代を取り出した」の記録。current＝今の印紙代の合計と同じ額で押した（違えば押し直し） */
export interface CashStampOut {
  amount: number;
  count: number;
  takenBy: string | null;
  takenAt: string | null;
  current: boolean;
}

/** F. 突合。slipRows＝母数の伝票すべて／ledgerRows＝当日の出納帳の全行（2 列の完全な一覧に使う） */
export interface CashReconcileRow {
  slipId: number;
  slipNo: number;
  customerName: string;
  /** 伝票合計 */
  slipAmount: number;
  /** 印紙の差し引き（0|200）。束の合計で判定され、束の第 1 伝票にだけ付く（契約 v1.2） */
  stampDeduction?: number;
  /** 払った現金（現金の伝票は slipAmount − stampDeduction、現金でない伝票は 0）。「今日の取引履歴」列はこれを出す */
  paidAmount?: number;
  paymentMethod?: string;
  status?: string;
  slipDate: string;
  ledgerId?: number;
  ledgerAmount?: number;
  entryDate?: string;
  note: string;
  /** 印刷した時刻（JST・ISO）。漏記の行の「時刻」に使う（v3 ③） */
  printedAt?: string | null;
  /** 品目名を「、」で並べた摘要 */
  items?: string | null;
  /** 顧客主档のフリガナ（検索用・表示しない） */
  customerKana?: string | null;
  /** 説明の文（任意）。金額不符ではない。画面は依存しない */
  stampNote?: string;
}

export interface CashReconcileLedgerRow {
  ledgerId: number;
  slipId?: number | null;
  slipNo?: number | null;
  customerName?: string;
  amount: number;
  entryDate: string;
  paymentMethod: string;
  edited: boolean;
  version: number;
  stampDeduction?: number;
  /** 以下 v3 ③（無ければ旧サーバ）。記入した時刻（JST・ISO）・担当・品目・フリガナ・伝票合計 */
  confirmedAt?: string | null;
  operatorName?: string | null;
  items?: string | null;
  customerKana?: string | null;
  slipAmount?: number;
  /** 「確認済み」の印（目印だけ・金額に効かない） */
  checked?: boolean;
  checkedAt?: string | null;
  checkedBy?: string | null;
}

/** 出納帳の金額修正の履歴 1 件（GET /cash/ledger/{id}/changes） */
export interface LedgerChange { at: string; operator: string; before: number; after: number; reason: string }

export interface CashReconcile {
  date: string;
  ledgerSide: { count: number; amount: number; cashAmount: number };
  slipSide: { count: number; amount: number };
  missing: CashReconcileRow[];
  extra: CashReconcileRow[];
  mismatch: CashReconcileRow[];
  edited: CashReconcileRow[];
  crossDay: CashReconcileRow[];
  slipRows: CashReconcileRow[];
  ledgerRows: CashReconcileLedgerRow[];
  /** 日結の式に入らない行（販売伝票の出納帳の行・手書きの経費）。灰色で見せるだけ（v3 第 3 批）。古いサーバは返さない */
  outsideRows?: CashOutsideRow[];
}

/** 日結に入らない行（大王 10-17「保持现口径」＝③ は仕入の現金支払だけ）。差額・突合・確認済みには関わらない */
export interface CashOutsideRow {
  kind: 'SALE' | 'EXPENSE';
  /** 販売の出納帳の行 id */
  ledgerId?: number | null;
  /** 経費の id */
  expenseId?: number | null;
  slipId?: number | null;
  slipNo?: number | null;
  /** 販売はお客様、経費は科目 */
  customerName?: string | null;
  customerKana?: string | null;
  /** 販売は品目、経費は摘要 */
  items?: string | null;
  amount: number;
  paymentMethod: string;
  /** 記入（経費は支払）の時刻 ISO */
  at?: string | null;
  operatorName?: string | null;
  /** 経費だけ: 現金支払の事実（三口座の PETTY_EXPENSE_PAID_OUT）がある＝金額を直す・取り消すはできない（現金返却で戻す） */
  locked?: boolean;
  /** 経費だけ: 金額修正の履歴（古い順） */
  history?: CashExpenseAmend[];
}

/** 手書き経費の金額修正 1 回（第 4 批）。監査 EXPENSE UPDATE から読む */
export interface CashExpenseAmend {
  at: string | null;
  by: string | null;
  beforeAmount: number | null;
  amount: number | null;
  reason: string | null;
}

/** B/E2. 1 日の状態（GET /cash/summary?date=D の新項目。既存の項目は旧ページが使うので触らない） */
export interface CashDaySummary {
  opening: CashOpening;
  /** 中途の補充の累計（負の増分を含む） */
  midDeposits: number;
  purchaseSpent: number;
  expectedRemaining: number;
  formulaVersion: 1 | 2 | 3;
  /** その日の印紙代の合計と件数（サーバが判定・5 万円超は束の合計）。v3 ではこれを決算時に箱から取り出す */
  stampDeductionTotal?: number;
  stampCount?: number;
  /** v3 ④ STEP 1 を押した記録（押していなければ無い） */
  stampOut?: CashStampOut;
  /** 後端が持っている能力（無ければ「まだ無い」）。ledgerAmend＝PUT /cash/ledger/{id}/amount（2b・10-16 以降は false）／ledgerChecked＝PUT /cash/ledger/{id}/checked（v3 ③） */
  capabilities?: { ledgerAmend?: boolean; ledgerChecked?: boolean };
  closed?: CashClosed;
  /** 決算の後に入った変更（監査の時刻 > closed_at）。items は v3 以降のサーバだけ */
  postCloseChanges?: { count: number; lastAt: string | null; items?: PostCloseItem[] };
  /** 締め忘れ（前回の決算の翌日〜前日に現金の動きがあるのに日結が無い）。新式の式には効かない・知らせるだけ */
  prevUnsettled?: { lastClosed: string; from: string; to: string };
}

/** 契約が定めるエラーの code（画面はこれで分岐する。message は toast 用の日本語全文） */
export type CashDailyErrorCode =
  | 'REPLENISH_STALE'
  | 'REPLENISH_NEGATIVE'
  | 'REPLENISH_NOT_FOUND'
  | 'REPLENISH_LINE_NOT_FOUND'
  | 'REPLENISH_LINE_DELETED'
  | 'REPLENISH_UNDO_UNAVAILABLE'
  | 'DRAFT_CONFLICT'
  | 'EXPECTED_CHANGED'
  | 'NOTES_REQUIRED'
  | 'NOTES_TOO_LONG'
  | 'NOT_CASH'
  | 'LEDGER_VERSION_CONFLICT';

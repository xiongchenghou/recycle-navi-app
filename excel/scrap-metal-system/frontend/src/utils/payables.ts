// ========== 買掛金・支払方法 純関数ヘルパー ==========
// SlipForm / CustomerManagement / PayablesPage / TransactionHistory で共用。

export type PaymentMethod = 'CASH' | 'MONTHLY' | 'TRANSFER' | 'PAY_LATER';

/**
 * 出納帳の行が持つ支払方法。後日払いは<b>払った日に現金</b>として入るので、行には現れない
 * （行が後日払いだったかは {@code CashLedgerEntry.payLater} が言う）。顧客の既定にできるのも同じ 3 つ。
 */
export type LedgerPaymentMethod = Exclude<PaymentMethod, 'PAY_LATER'>;

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: '現金',
  MONTHLY: '月結',
  TRANSFER: '振込',
  PAY_LATER: '後日払い',
};

// ========== 出納帳の現金／非現金の切り分け（W3） ==========

/**
 * 出納帳スナップショット (cash_ledger_entries.payment_method) を正規化する。
 *
 * null・空・未知の値はすべて CASH に倒す。後端の日次締めが
 * `COALESCE(payment_method,'CASH') = 'CASH'` で理論残高を作っているため
 * (CashLedgerEntryMapper.sumCashByDate)、ここで別の倒し方をすると
 * 画面と理論残高が静かに食い違う。V7 以前の行は NULL なので必ず通る道。
 */
export function normalizeLedgerPaymentMethod(raw?: string | null): LedgerPaymentMethod {
  return raw === 'MONTHLY' || raw === 'TRANSFER' ? raw : 'CASH';
}

/** その日の現金清算（点鈔）に算入されるか。現金のみ true。 */
export function isSettledInCash(raw?: string | null): boolean {
  return normalizeLedgerPaymentMethod(raw) === 'CASH';
}

/** 支払方法の表示順ランク。昇順ソートで非現金が上に集まる（月結→振込→現金）。 */
export function paymentMethodSortRank(raw?: string | null): number {
  const m = normalizeLedgerPaymentMethod(raw);
  return m === 'MONTHLY' ? 0 : m === 'TRANSFER' ? 1 : 2;
}

export interface LedgerRunningInput {
  /** 帳簿日。日ごとリセットのキー（省略時は全行が同じ束＝従来どおり） */
  entryDate?: string | null;
  id: number;
  amount?: number | null;
  paymentMethod?: string | null;
  confirmedAt?: string | null;
}

export interface LedgerRunningRow {
  /** 確認時刻の昇順で振る通し番号。現金・非現金を問わず全行に振る */
  seq: number;
  /** 現金累計。非現金行は null（累計を進めない＝画面に「—」を出す） */
  running: number | null;
}

/**
 * 出納帳明細の通し番号と「差引残高」を作る。
 *
 * <p><b>現金だけを足す</b>（裁定 179・2026-10-30 大王問答卡。2026-08-08 の「全支払方法を混ぜる」を覆した）:</p>
 * <ul>
 *   <li><b>現金行だけが累計を進める</b> — 月結・振込の行は null（画面は「—」）。混ぜると
 *       時刻順の端の行が式の帯の「− 現金伝票」とも理論残高とも合わず、毎日合わない数字を眺めることになる</li>
 *   <li><b>負数</b> — 「客に金を渡した＝会社から出た」。符号は記帳の癖ではなく事実</li>
 *   <li><b>日ごとにリセット</b> — 時刻順の端の現金行がその日の現金伝票支払の合計になる</li>
 * </ul>
 *
 * <p>通し番号（seq）は非現金も含めて振る（帳簿の行番号であり、累計とは別）。</p>
 *
 * <p>⚠️ <b>「日付キーが変わったら 0 に戻す」単一走査で書いてはいけない。</b>
 * entryDate(帳簿日) と confirmedAt(記帳した瞬間) は食い違う — 6/7 の帳簿を 8/4 に
 * 記帳できるため、時系列走査が 6/7 → 8/4 → 6/7 と往復した瞬間、リセット式は
 * 6/7 の累計を 2 回作る。必ず日ごとの「口座」を持つこと。</p>
 *
 * <p>単日モードでは全行の entryDate が同一なので口座は 1 つ = 従来と恒等。</p>
 */
export function ledgerDayKey(e: { entryDate?: string | null }): string {
  return e.entryDate || '';
}

export function buildLedgerRunningTotals(
  entries: LedgerRunningInput[]
): Map<number, LedgerRunningRow> {
  const chronological = [...entries].sort((a, b) =>
    (a.confirmedAt || '').localeCompare(b.confirmedAt || '')
  );
  const map = new Map<number, LedgerRunningRow>();
  const perDay = new Map<string, number>();
  chronological.forEach((e, i) => {
    if (!isSettledInCash(e.paymentMethod)) {
      map.set(e.id, { seq: i + 1, running: null });
      return;
    }
    const key = ledgerDayKey(e);
    const next = (perDay.get(key) ?? 0) - (e.amount ?? 0);
    perDay.set(key, next);
    map.set(e.id, { seq: i + 1, running: next });
  });
  return map;
}

export interface LedgerCashSplit {
  cashTotal: number;
  nonCashTotal: number;
  cashCount: number;
  nonCashCount: number;
}

/** 出納帳明細を現金／非現金に割る（日付グループ見出し用）。混ぜた合計は出さない。 */
export function splitLedgerByCash(entries: LedgerRunningInput[]): LedgerCashSplit {
  const split: LedgerCashSplit = { cashTotal: 0, nonCashTotal: 0, cashCount: 0, nonCashCount: 0 };
  for (const e of entries) {
    const amount = e.amount ?? 0;
    if (isSettledInCash(e.paymentMethod)) {
      split.cashTotal += amount;
      split.cashCount++;
    } else {
      split.nonCashTotal += amount;
      split.nonCashCount++;
    }
  }
  return split;
}


/**
 * 顧客マスタの「売り先」フラグから伝票種別の既定を決める（M1）。
 *
 * 顧客未選択（マスタに無い相手）は必ず PURCHASE。判定材料が無いのに売り扱いに
 * すると、締めの誤差が金額の 2 倍になる方向へ倒れるため、迷ったら仕入に落とす。
 * 一回限りの売り／買いは、この既定を伝票画面のスイッチで上書きする。
 */
export function resolveSlipTypeForCustomer(
  customer?: { isSalesPartner?: boolean | null } | null
): 'PURCHASE' | 'SALE' {
  return customer?.isSalesPartner === true ? 'SALE' : 'PURCHASE';
}

// ========== 幽霊買掛金（元伝票が作廃・削除された行）の遮断 ==========

export interface DetachablePayable {
  status: string;
  /** 後端が返す「元伝票が作廃・削除済み」フラグ。旧サーバーは返さない */
  slipVoided?: boolean | null;
}

/**
 * 元伝票が作廃・削除され、債務の根拠を失った買掛金かどうか。
 *
 * 既に CANCELLED の行は対象外 — 無効化済みで一覧の合計にも自動充当にも入らず、
 * 赤くしても「対応が必要」という誤ったシグナルにしかならない。
 * slipVoided が undefined（後端が未デプロイ）のときは false に倒す。判定材料が
 * 無いのに幽霊扱いすると、正常な未払を払えなくして現場を止めてしまう。
 */
export function isDetachedPayable(p: DetachablePayable): boolean {
  return p.slipVoided === true && p.status !== 'CANCELLED';
}

/**
 * 支払モーダルに出してよい買掛金だけを残す（未払・一部支払、かつ幽霊でない）。
 *
 * 後端の findOpenForUpdate でも除外しているが、画面に出す時点で消す。
 * 出したうえで送信時に弾くと、現場には「一覧の合計どおり払ったのに拒否された」
 * としか見えず、原因が伝わらない。
 */
export function selectPayableTargets<T extends DetachablePayable>(rows: T[]): T[] {
  return rows.filter(
    p => (p.status === 'UNPAID' || p.status === 'PARTIAL') && !isDetachedPayable(p)
  );
}

// ========== 手動充当バリデーション ==========

export interface AllocationInputRow {
  payableId: number;
  /** この買掛金の残高（これを超えて充当できない） */
  remaining: number;
  /** ユーザー入力の充当金額（文字列 or 数値。空は 0 扱い） */
  input: string | number;
}

export interface AllocationValidation {
  /** payableId → エラーメッセージ */
  rowErrors: Record<number, string>;
  /** 充当合計（有効な数値のみ合算） */
  totalAllocated: number;
  /** 支払金額 - 充当合計（→ 前払残高へ）。invalid 時は 0 */
  remainder: number;
  valid: boolean;
  /** 充当合計が支払金額を超えている場合の全体エラー */
  totalError: string | null;
}

function parseAmount(input: string | number): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  const trimmed = input.trim();
  if (trimmed === '') return 0;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/**
 * 手動充当の検証。
 * ルール:
 * - 各行: 0 以上の整数、かつ残高(remaining)以下
 * - 合計: 支払金額 + 前払プール(prepaidPool) 以下
 *   （「前払残高を使用」時は prepaidPool > 0 → 現金+前払の合算まで充当可能）
 * - 余り(remainder) = max(0, 支払金額 - 充当合計) → 前払残高へ
 *   （前払プールは余りに含めない — 使わなかった前払は残高のまま）
 */
export function validateAllocations(
  paymentAmount: number,
  rows: AllocationInputRow[],
  prepaidPool = 0,
  /** 上限の呼び名。買掛=「支払金額」(既定)。売掛の入金登録=「入金額」、事後充当=「未充当額」 */
  capLabel = '支払金額',
  messages: {
    invalidNumber: string;
    nonNegative: string;
    integer: string;
    overBalance: string;
    overCap: (label: string) => string;
    overCapWithPrepaid: (label: string) => string;
  } = {
    invalidNumber: '数値を入力してください',
    nonNegative: '0以上を入力してください',
    integer: '整数で入力してください',
    overBalance: '残高を超えています',
    overCap: (label) => `充当合計が${label}を超えています`,
    overCapWithPrepaid: (label) => `充当合計が${label}+前払残高を超えています`,
  }
): AllocationValidation {
  const rowErrors: Record<number, string> = {};
  let totalAllocated = 0;

  for (const row of rows) {
    const amount = parseAmount(row.input);
    if (amount === null) {
      rowErrors[row.payableId] = messages.invalidNumber;
      continue;
    }
    if (amount < 0) {
      rowErrors[row.payableId] = messages.nonNegative;
      continue;
    }
    if (!Number.isInteger(amount)) {
      rowErrors[row.payableId] = messages.integer;
      continue;
    }
    if (amount > row.remaining) {
      rowErrors[row.payableId] = messages.overBalance;
      continue;
    }
    totalAllocated += amount;
  }

  const cap = paymentAmount + prepaidPool;
  const totalError =
    totalAllocated > cap
      ? prepaidPool > 0
        ? messages.overCapWithPrepaid(capLabel)
        : messages.overCap(capLabel)
      : null;

  const valid = Object.keys(rowErrors).length === 0 && totalError === null;
  const remainder = valid ? Math.max(0, paymentAmount - totalAllocated) : 0;

  return { rowErrors, totalAllocated, remainder, valid, totalError };
}

/**
 * ダッシュボードの買掛金バナーを出すか。
 *
 * <p>2026-09-01 に足した。それまでは `payableSummary` が非 null なら
 * <b>0 件でも常に描画</b>していたので、「期日超過 0件 ¥0 ・本日期日 0件」という
 * <b>能動的な安心表示</b>が出続けていた。売掛側は `openTotal > 0` で守っていて
 * 「空の行は情報ではない」とコメントまで書いてあったのに、買掛側だけ漏れていた。</p>
 *
 * <p>9/1 のアーカイブ直後は買掛が実際に 0 件になり、しかも<b>未決済の債務は
 * archive 側へ移っただけ</b>（消えたのは債務ではなく追跡手段）という状況だったので、
 * この行がまさに事実を覆い隠す形になっていた。</p>
 *
 * <p>判定を JSX に埋めない（この画面には描画テストが無く、埋めると誰も守れない）。</p>
 */
export function shouldShowPayableBanner(summary: {
  unpaidCount?: number;
  partialCount?: number;
  detachedCount?: number;
} | null | undefined): boolean {
  if (!summary) return false;
  return (summary.unpaidCount ?? 0) > 0
    || (summary.partialCount ?? 0) > 0
    || (summary.detachedCount ?? 0) > 0;
}

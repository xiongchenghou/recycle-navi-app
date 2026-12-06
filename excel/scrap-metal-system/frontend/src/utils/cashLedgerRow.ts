/**
 * 出納帳の 1 行を「帳簿として読める形」に組み立てる純関数。
 *
 * <p>この画面には描画テストが 1 本も無い（jsdom を入れない方針）。
 * だから<b>判断は全部ここへ出して vitest で固定し、JSX には並べるだけをさせる</b>。
 * 摘要の作り方や未払の見分け方が JSX に散ると、二つある行レンダラ
 * （期間表示のグループ内と単日）のどちらか片方だけ直る事故が必ず起きる。</p>
 */

import type { TranslationKey } from '../i18n';
import type { CashLedgerEntry } from '../types';

/* ========================================================================
 *  摘要
 * ===================================================================== */

/**
 * 摘要 = 「顧客名 品目名、品目名 仕入」。
 *
 * <p>大王が何年も使ってきた実物の出納帳がこの形で、<b>一行で「誰から何を買ったか」が
 * 読める</b>のが要点（大王「一目了然就知道这单是谁，收了啥」）。
 * これが無いと品目を見るのに行ごとにモーダルを開くことになり、1日50〜90回になる。</p>
 *
 * <p>顧客名は別セルで見出しに揃えて出すので、ここが返すのは<b>品目以降</b>だけ。
 * 品目が取れなかった行（後端の充填失敗・明細ゼロ）は「仕入」だけを返す —
 * 空文字にすると、その行だけ摘要欄が無地になって「何かが壊れている」ように見える。</p>
 */
export function ledgerSummaryTail(entry: Pick<CashLedgerEntry, 'itemSummary'>): string {
  const items = (entry.itemSummary || '').trim();
  return items ? `${items} 仕入` : '仕入';
}

/**
 * 顧客名の後ろに添える登録番号（大王 09-27「法人客户一定要带上登録番号」）。
 * 番号の無い客（個人）は空文字 —— 何も出さず場所も取らない。形の検査は後端が済ませている。
 */
export function ledgerRegistrationLabel(entry: Pick<CashLedgerEntry, 'invoiceRegistration'>): string {
  const reg = (entry.invoiceRegistration ?? '').trim();
  return reg ? `（${reg}）` : '';
}

/* ========================================================================
 *  支払 × 未払
 * ===================================================================== */

export type LedgerPaymentTone = 'cash' | 'settled' | 'open' | 'ghost';

/**
 * 出納帳 1 行の支払の顔。
 *
 * <p>⚠️ <b>文案ではなく i18n のキー</b>を持つ（大王の裁定 2026-09-17「中英日页面要一定分开」）。
 * 2026-09-17 まで日本語の文そのものを返しており、中文・English の画面でも
 * 行の後置きとホバー説明が日本語で出ていた。</p>
 */
export interface LedgerPaymentLabel {
  /** 「現金」「月結」「振込」の i18n キー */
  method: TranslationKey;
  /** 「済」「未払」「一部」。現金は後置きなし（渡した瞬間に完了しているので） */
  suffix: TranslationKey | null;
  tone: LedgerPaymentTone;
  /** ホバーで出す説明。なぜその色なのかを言葉で持たせる。差し込み `{method}` は呼び出し点が t(method) を入れる */
  title: TranslationKey;
}

/** V7 以前の行は paymentMethod が NULL。後端の日次締めが COALESCE(...,'CASH') なので合わせる */
function methodLabel(method?: string | null): TranslationKey {
  switch (method) {
    case 'MONTHLY':
      return 'slip.payment.monthly';
    case 'TRANSFER':
      return 'slip.payment.transfer';
    default:
      return 'slip.payment.cash';
  }
}

/**
 * 支払セルの表示。大王の要望は「出納帳を見たときに、どの月結・振込がまだ結んで
 * いないのかが分かること」。
 *
 * <p>判定の順番に意味がある:</p>
 * <ol>
 *   <li><b>現金は買掛金を見ない</b> — 渡した瞬間に完了なので、買掛金が無いのが正常</li>
 *   <li>月結・振込で <b>買掛金が無い(null)</b> のは異常 = <code>ghost</code>。
 *       顧客未登録で計上できなかった経路（記帳時に warning が出ているはず）で、
 *       このまま放置すると金が静かに前払残高へ化ける。<b>「済」と混ぜてはいけない</b></li>
 *   <li>UNPAID / PARTIAL = <code>open</code>（まだ払っていない）</li>
 *   <li>PAID = <code>settled</code></li>
 *   <li>CANCELLED = 債務が取消された。伝票は生きているので <code>ghost</code> 扱いで目を引かせる</li>
 * </ol>
 */
/**
 * <b>CSV 用の日本語。画面の訳（i18n）とは独立に固定する。</b>
 *
 * <p>🔴 なぜ二重に持つのか —— `businessOutputIsolation.guard.test.ts` が
 * `utils/cashLedgerCsv.ts` に i18n の import を禁じている。大王の Excel 関数が
 * CSV の値を逐字で参照するので、<b>画面の訳を変えたら CSV も変わる</b>という繋がりを
 * 作ってはいけない。だからここは「重複」ではなく<b>意図的な分離</b>。</p>
 *
 * <p>⚠️ `ledgerPaymentLabel` が返しうるキーを全部持つこと。
 * 欠けると CSV に `undefined` が出る（`cashLedgerRow.test.ts` が網羅を断言している）。</p>
 */
export const LEDGER_PAYMENT_JA: Record<string, string> = {
  'slip.payment.cash': '現金',
  'slip.payment.monthly': '月結',
  'slip.payment.transfer': '振込',
  // 後日払いを払った日の行。🔴 CSV は「現金」のまま —— その日に現金が出た行で、
  // 大王の Excel 関数は支払欄の値を逐字で見る（新しい値を足すと現金の集計から漏れる）。画面だけ「後日払い」と名乗る
  'slip.payment.payLater': '現金',
  'ledgerRow.suffix.unpaid': '未払',
  'ledgerRow.suffix.partial': '一部',
  'ledgerRow.suffix.paid': '済',
  'ledgerRow.suffix.cancelled': '取消',
  'ledgerRow.suffix.noPayable': '債務なし',
};

export function ledgerPaymentLabel(
  entry: Pick<CashLedgerEntry, 'paymentMethod' | 'payableStatus'> & Partial<Pick<CashLedgerEntry, 'payLater'>>
): LedgerPaymentLabel {
  // 後日払いを払った日の行: 帳簿上は現金（その日に渡した）。支払欄は「後日払い」と名乗る（草稿 ⑤）
  if (entry.payLater === true) {
    return { method: 'slip.payment.payLater', suffix: null, tone: 'cash', title: 'ledgerRow.pay.payLater' };
  }
  const method = methodLabel(entry.paymentMethod);
  const isCash = entry.paymentMethod !== 'MONTHLY' && entry.paymentMethod !== 'TRANSFER';

  if (isCash) {
    return {
      method,
      suffix: null,
      tone: 'cash',
      title: 'ledgerRow.pay.cash',
    };
  }

  switch (entry.payableStatus) {
    case 'UNPAID':
      return { method, suffix: 'ledgerRow.suffix.unpaid', tone: 'open', title: 'ledgerRow.pay.unpaid' };
    case 'PARTIAL':
      return { method, suffix: 'ledgerRow.suffix.partial', tone: 'open', title: 'ledgerRow.pay.partial' };
    case 'PAID':
      return { method, suffix: 'ledgerRow.suffix.paid', tone: 'settled', title: 'ledgerRow.pay.paid' };
    case 'CANCELLED':
      return { method, suffix: 'ledgerRow.suffix.cancelled', tone: 'ghost', title: 'ledgerRow.pay.cancelled' };
    default:
      return { method, suffix: 'ledgerRow.suffix.noPayable', tone: 'ghost', title: 'ledgerRow.pay.noPayable' };
  }
}

/** その行はまだ払い終わっていないか（表頭の集計もこれで数える — 二重定義を作らない） */
export function isLedgerUnpaid(
  entry: Pick<CashLedgerEntry, 'paymentMethod' | 'payableStatus'>
): boolean {
  return ledgerPaymentLabel(entry).tone === 'open';
}

export interface LedgerUnpaidSummary {
  count: number;
  /** 残額の合計。買掛金が残額を持たない行は 0 として足す */
  total: number;
}

/**
 * 表頭に出す「未払 N件 ¥X」。**0 件のときは出さない**（有るときだけ目に入るのが要点で、
 * 常時「未払 0件」と書くと、有るときの重さが伝わらなくなる）。
 *
 * <p>残額は `payableRemaining`（＝ amount − paidAmount）を足す。伝票金額を足すと
 * 一部払いの行が満額で数えられて、実際より多く見える。</p>
 */
export function summarizeLedgerUnpaid(entries: readonly CashLedgerEntry[]): LedgerUnpaidSummary {
  let count = 0;
  let total = 0;
  for (const e of entries) {
    if (!isLedgerUnpaid(e)) continue;
    count += 1;
    total += e.payableRemaining ?? 0;
  }
  return { count, total };
}

/**
 * 情報未提供の差し引きの小札（扣税・裁定 49-3）。
 *
 * <p>🔴 <b>金額そのものは既に引いた後</b>。帳簿の貸方はそのまま現金箱と突き合うので、
 * ここが足すのは「この行はなぜ帳簿価額より少ないのか」を一目で言う印だけ。
 * <b>列も行も増やさない</b>（「未払」の小札と同じ場所・同じ作法）。</p>
 *
 * <p>引かなかった伝票には出さない —— 「未提供だったが引かなかった」は
 * 帳簿の金額を 1 円も動かしていないので、帳簿の上で言うことが無い
 *（その事実は伝票と税理士向けの一覧が持っている）。</p>
 */
export function ledgerDeductionMark(
  entry: Pick<CashLedgerEntry, 'deductionAmount' | 'transitionalRate'>,
): { label: string; title: string } | null {
  const cut = entry.deductionAmount ?? 0;
  if (cut <= 0) return null;
  const rate = entry.transitionalRate;
  const amount = `−¥${cut.toLocaleString('ja-JP')}`;
  return {
    label: '情報未提供',
    title: rate == null
      ? `情報未提供のため ${amount} を調整しています（金額は調整後）`
      : `情報未提供のため ${amount} を調整しています（経過措置 ${rate}%・金額は調整後）`,
  };
}

/** 出納帳 CSV の「調整」欄。引いていない行は空（裁定 49-3） */
export function ledgerDeductionCsvCell(
  entry: Pick<CashLedgerEntry, 'deductionAmount' | 'transitionalRate'>,
): string {
  const cut = entry.deductionAmount ?? 0;
  if (cut <= 0) return '';
  const rate = entry.transitionalRate;
  return rate == null ? '情報未提供' : `情報未提供・経過措置 ${rate}%`;
}

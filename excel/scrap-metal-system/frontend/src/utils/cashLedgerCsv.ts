/**
 * 出納帳の CSV 出力。
 *
 * <p>大王は何年も Excel の出納帳で査帳してきた。画面で読めるようになっても、
 * <b>手元へ持って行って自分のやり方で並べ替える</b>道が要る。</p>
 *
 * <p><b>税理士へ出す 3 本の CSV とは別物</b>。あちらは
 * `backend/util/CsvUtil`（BOM + LF + 引用符なし）で実物をバイト単位に再現していて、
 * ゴールデンサンプル回帰が 1 バイトの変化も許さない。こちらは大王が自分で読む
 * ファイルなので、前端の流儀（BOM + CRLF + RFC4180 引用）に合わせる。
 * <b>混ぜないこと</b> — 片方の都合でもう片方を触ると、税理士向けの回帰が落ちる。</p>
 */

import type { CashLedgerEntry } from '../types';
import type { LedgerBundle } from '../api/cashManagement';
import { ledgerSummaryTail, ledgerPaymentLabel, ledgerDeductionCsvCell, LEDGER_PAYMENT_JA } from './cashLedgerRow';

/**
 * 列見出し。**逐字でテストが固定している** — 大王が Excel 側で作った関数や
 * 並べ替えがこの文言に依存しうるので、気軽に変えない。
 *
 * <p>画面に出していない「借方金額」を CSV には持つ。仕入では構造的に常に空だが、
 * 帳簿の形としては借方・貸方が対で並ぶのが正で、Excel へ持って行った先で
 * 列がずれないほうが大事（画面は狭いので落としてある）。</p>
 */
export const LEDGER_CSV_HEADERS = [
  // 🔴 帳簿の日は<b>年・月・日の 3 列</b>（大王 2026-11-10「年，月，日，各占一列，便利统计」）。
  // 大王が何年も使ってきた Excel の出納帳と同じ形 —— 年は<b>令和の数字</b>（2026 年 → 8）。
  // 9 月補録で渡した CSV もこの形で、大王の Excel の式・ピボットはこの 3 列を前提にする。
  // 以前の「日付」1 列（2026-06-07）を置き換えた。記帳日時（記帳した瞬間）は従来どおり 1 列
  '年',
  '月',
  '日',
  '当日',
  '伝票No',
  '摘要',
  '車号',
  '支払',
  '支払状況',
  '借方金額',
  '貸方金額',
  '差引残高',
  '担当者',
  '記帳日時',
  // 情報未提供の差し引き（扣税・裁定 49-3）。🔴 <b>末尾へ足す</b> ——
  // 大王が Excel 側で作った関数や並べ替えは既存の列位置に依存しうるので、間へ挿さない。
  // 貸方金額は既に引いた後なので、この欄は「なぜ少ないか」を言うだけ。
  '調整',
  // 相手の登録番号（大王 09-27「法人客户一定要带上登録番号」）。同じく<b>末尾へ</b>。番号の無い客は空欄
  '登録番号',
  // 🔴 1 回の取引（大王 2026-10-12「一次交易分好几单，加一起才超过5万…csv却看不出来」・草稿 8KscRGhP7uAtguVQ8jX5qw）。
  // 同じく<b>末尾へ 5 列</b>。続き伝票・拆单は同じ「取引まとめ」（T01…）。印紙代は取引に 1 回、頭の伝票の行だけ ¥200
  '取引まとめ',
  '取引の枚数',
  '取引合計',
  '印紙代',
  '実支払額',
] as const;

/** 出納帳の行 id → その行の取引（後端 /cash/ledger-bundles）。取れなかった行は取引の 5 列を空欄にする */
export type LedgerBundleLookup = ReadonlyMap<number, LedgerBundle>;

const num = (v: number | string | null | undefined): number => {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** 取引の頭（headSlipId）→「T01」。出す行の並びで最初に現れた順に振る（ファイルの中で数える） */
export function ledgerTransactionLabels(entries: readonly CashLedgerEntry[], bundles: LedgerBundleLookup): Map<number, string> {
  const labels = new Map<number, string>();
  for (const e of entries) {
    const b = bundles.get(e.id);
    if (!b || labels.has(b.headSlipId)) continue;
    labels.set(b.headSlipId, `T${String(labels.size + 1).padStart(2, '0')}`);
  }
  return labels;
}

/** 当日（期間）の締め: 取引の回数・伝票の枚数・貸方合計・印紙代（回数と額）・現金の実支払額 */
export interface LedgerDaySummary {
  transactions: number; slips: number; credit: number; stampCount: number; stampTotal: number; cashActual: number;
  /** 取引が取れなかった行の数（0 でなければ、取引・印紙の数字は欠けている） */
  missing: number;
}

export function ledgerDaySummary(entries: readonly CashLedgerEntry[], bundles: LedgerBundleLookup): LedgerDaySummary {
  const heads = new Set<number>();
  let credit = 0, stampCount = 0, stampTotal = 0, cashActual = 0, missing = 0;
  for (const e of entries) {
    const amount = num(e.amount);
    credit += amount;
    const b = bundles.get(e.id);
    if (!b) { missing += 1; continue; }
    heads.add(b.headSlipId);
    const stamp = num(b.stampDeduction);
    if (stamp > 0) { stampCount += 1; stampTotal += stamp; }
    if (b.paymentMethod === 'CASH') cashActual += amount - stamp;
  }
  return { transactions: heads.size, slips: entries.length, credit, stampCount, stampTotal, cashActual, missing };
}

/** 当日の締めの小さな CSV（項目,値）。明細の CSV の末尾には足さない（大王の Excel の式が合計行まで拾わないように） */
export function ledgerDaySummaryToCsv(sum: LedgerDaySummary, dateFrom: string, dateTo?: string | null): string {
  const period = !dateTo || dateTo === dateFrom ? dateFrom : `${dateFrom}〜${dateTo}`;
  const rows: [string, string | number][] = [
    ['期間', period], ['取引の回数', sum.transactions], ['伝票の枚数', sum.slips], ['貸方金額合計', sum.credit],
    ['印紙代の回数', sum.stampCount], ['印紙代合計', sum.stampTotal], ['実支払額合計（現金）', sum.cashActual],
  ];
  if (sum.missing > 0) rows.push(['取引を読めなかった行', sum.missing]);
  return '\uFEFF' + ['項目,値', ...rows.map(([k, v]) => `${cell(k)},${cell(v)}`)].join('\r\n') + '\r\n';
}

const cell = (v: string | number | null | undefined): string => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * 帳簿の日（`2026-06-07`）→ CSV の年・月・日の 3 欄（`8`,`6`,`7`）。年は令和、月日は先頭の 0 を付けない
 * （大王の Excel 出納帳と同じ）。令和より前の日・読めない値は<b>捨てずに</b>年の欄へ原文のまま置き、月日は空にする。
 */
export function ledgerCsvDateCells(entryDate?: string | null): [string, string, string] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((entryDate ?? '').trim());
  if (!m) return [entryDate ?? '', '', ''];
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  // 令和元年 = 2019-05-01
  if (y < 2019 || (y === 2019 && mo < 5)) return [entryDate ?? '', '', ''];
  return [String(y - 2018), String(mo), String(d)];
}

/** 行に貼る差引残高。画面と同じ値を渡す（CSV 側で数え直さない＝口径が割れない） */
export type LedgerRunningLookup = (entry: CashLedgerEntry) => number | null | undefined;

/**
 * 日時を Excel が素直に読む形へ。
 *
 * <p>後端が返すのは `2026-06-07T08:14:27.032451`（ISO + マイクロ秒）。そのまま出すと
 * Excel は文字列として扱い、日時としての並べ替えも書式設定もできない。
 * <b>実データで確かめて気付いた</b> — テストの作り物は `2026-06-07 08:14:00` の形で
 * 書いていたので、テストだけでは見えなかった。</p>
 *
 * <p>秒までは残す（同じ分に複数記帳される日があり、切ると順序が消える）。
 * 読めない値はそのまま返す — 勝手に捨てるより、目に見えたほうがよい。</p>
 */
export function formatCsvDateTime(raw?: string | null): string {
  if (!raw) return '';
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(raw.trim());
  return m ? `${m[1]} ${m[2]}` : raw;
}

/**
 * 1 行 = 1 伝票。列は画面と同じ並び（+ 借方金額）。
 *
 * <p>⚠️ <b>日時は行ごとに完全な形で書く</b>。画面は見出しに日付を 1 回出せば足りるが、
 * ファイルは行が自立していないと、並べ替えた瞬間にどの日か分からなくなる。</p>
 *
 * <p>⚠️ `entryDate`（伝票の取引日 = 帳簿の日）と `confirmedAt`（記帳した瞬間）は
 * <b>食い違う</b>。6/7 の帳簿を 8/4 に記帳できるので、両方を別の列で出す。</p>
 */
export function ledgerToCsv(entries: readonly CashLedgerEntry[], running: LedgerRunningLookup,
  bundles: LedgerBundleLookup = new Map()): string {
  const lines: string[] = [LEDGER_CSV_HEADERS.join(',')];
  const labels = ledgerTransactionLabels(entries, bundles);
  // 行番号は**日付ごとに 1 から**振る。画面が範囲表示で日付グループごとに
  // 振り直しているので、そこに合わせないと 1 行ずつ突き合わせられない。
  //
  // ⚠️ ここをフラットな通し番号にすると、`2026-08-11, 5` のような
  // **その日には存在しない番号**が出る（8/11 は 2 件しかないのに 5 と書く）。
  // 実測で出た回帰 — 「画面と違う」より「それ自体が嘘」なのが悪い。
  //
  // ⚠️ **見出しの「当日」は変えない。** 画面側は `#` に改名したが、この文言は
  // 大王が Excel 側で作った関数や並べ替えが依存しうる（このファイルのテストが
  // 明示的に警告している）。改名するなら大王に確認してから。
  const rowNoByDate = new Map<string, number>();
  for (const e of entries) {
    const dateKey = e.entryDate || '';
    const rowNo = (rowNoByDate.get(dateKey) ?? 0) + 1;
    rowNoByDate.set(dateKey, rowNo);
    const pay = ledgerPaymentLabel(e);
    const run = running(e);
    lines.push(
      [
        ...ledgerCsvDateCells(e.entryDate).map(cell),
        cell(rowNo),
        cell(e.slipNo),
        cell(`${e.customerName ?? ''} ${ledgerSummaryTail(e)}`.trim()),
        cell(e.plateNo),
        cell(LEDGER_PAYMENT_JA[pay.method]),
        // 現金は「渡した瞬間に完了」なので状況欄は空。月結・振込だけが状態を持つ
        cell(pay.suffix ? LEDGER_PAYMENT_JA[pay.suffix] : ''),
        // 借方は仕入では構造的に常に空。列だけ帳簿どおり残す
        '',
        cell(e.amount),
        cell(run ?? ''),
        cell(e.operatorName),
        cell(formatCsvDateTime(e.confirmedAt)),
        cell(ledgerDeductionCsvCell(e)),
        cell(e.invoiceRegistration ?? ''),
        ...transactionCells(e, bundles.get(e.id), labels),
      ].join(',')
    );
  }
  // BOM + CRLF。Excel が UTF-8 と気付かず文字化けするのを防ぐ（前端の他5本と同じ）
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** 取引の 5 列。取引が取れなかった行は空欄（推測で埋めない） */
function transactionCells(e: CashLedgerEntry, b: LedgerBundle | undefined, labels: Map<number, string>): string[] {
  if (!b) return ['', '', '', '', ''];
  const stamp = num(b.stampDeduction);
  return [cell(labels.get(b.headSlipId) ?? ''), cell(b.bundleSize), cell(num(b.bundleTotal)), cell(stamp), cell(num(e.amount) - stamp)];
}

/**
 * ファイル名。単日は 1 つの日付、期間は両端。
 * `ReceivablesPage` / `PayablesPage` の規則に合わせる。
 */
export function ledgerCsvFileName(dateFrom: string, dateTo?: string | null): string {
  if (!dateTo || dateTo === dateFrom) return `出納帳_${dateFrom}.csv`;
  return `出納帳_${dateFrom}_${dateTo}.csv`;
}

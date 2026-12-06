// ========== 税理士報告 純関数ヘルパー ==========
// TaxReportPage で使用。表示ラベル・生成ボタン状態・mailto URL の純ロジックを集約。

import type {
  TaxReportStatusCode,
  TaxReportFileType,
  TaxReportPreflightCheck,
  TaxReportPreflightResult,
  TaxReportMailDraft,
} from '../types';
import { buildHistoryUrl } from './historyLinks';

type GenerateCopyKey =
  | 'taxReport.generate.generating'
  | 'taxReport.generate.correction'
  | 'taxReport.generate.threeFiles'
  | 'taxReport.generate.withIssues'
  | 'taxReport.generate.busyReason'
  | 'taxReport.generate.saleMissingReason'
  | 'taxReport.generate.reasonRequired';
type TaxReportTranslate = (key: GenerateCopyKey, params?: Record<string, string | number>) => string;

// ---------- ステータス表示 ----------

export const TAX_REPORT_STATUS_LABELS: Record<TaxReportStatusCode, string> = {
  NOT_STARTED: '未生成',
  GENERATED: '生成済',
  SENT: '送付済',
  CHANGED_AFTER_SENT: '送付後変更あり',
  CORRECTION_GENERATED: '修正版生成済',
};

/** ui/Badge の variant に対応する色 */
export type TaxReportBadgeVariant = 'gray' | 'blue' | 'emerald' | 'orange' | 'red';

export const TAX_REPORT_STATUS_BADGES: Record<TaxReportStatusCode, TaxReportBadgeVariant> = {
  NOT_STARTED: 'gray',
  GENERATED: 'blue',
  SENT: 'emerald',
  CHANGED_AFTER_SENT: 'orange',
  CORRECTION_GENERATED: 'blue',
};

// ---------- ファイル種別表示 ----------

export const TAX_REPORT_FILE_LABELS: Record<TaxReportFileType, string> = {
  SALES: '売上記録',
  PURCHASE: '仕入記録',
  EXPENSE: '経費一覧',
  PURCHASE_TAX_BASIS: '仕入税額根拠',
  ZIP: 'ZIP一括',
  PENDING_OUTBOUND: '待確認出荷一覧',
  VOIDED_PURCHASE: '作廃仕入一覧',
};

/**
 * ZIP に入る種別（後端 TaxReportService の zipEntries と同じ 5 つ）。
 * PENDING_OUTBOUND / VOIDED_PURCHASE は確認用で ZIP の外。
 */
// TRANSFER_FEE（振込手数料一覧・裁定 275）は手数料が在る月だけ ZIP に入る
const ZIP_MEMBER_FILE_TYPES: readonly string[] = ['PURCHASE', 'SALES', 'EXPENSE', 'PURCHASE_TAX_BASIS', 'TRANSITIONAL_RELIEF', 'TRANSFER_FEE'];

/** 提示の文は「この ZIP は古い」なので、CSV を 1 本だけ落とすときには出さない */
export function warnsStaleZipOnDownload(fileType: string, contentStale: boolean | undefined): boolean {
  return fileType === 'ZIP' && contentStale === true;
}

/**
 * この版の ZIP に何ファイル入っているか。過去の版は 4 ファイルのこともあるので決め打ちしない。
 * 一覧がまだ無いときは null（数を騙らない）。
 */
export function zipMemberCount(files: readonly { fileType: string }[] | null | undefined): number | null {
  if (!files) return null;
  const n = files.filter((f) => ZIP_MEMBER_FILE_TYPES.includes(f.fileType)).length;
  return n > 0 ? n : null;
}

/** ファイル一覧の表示順（ZIP が主ボタン） */
export const TAX_REPORT_FILE_ORDER: TaxReportFileType[] = [
  'ZIP',
  'SALES',
  'PURCHASE',
  'PURCHASE_TAX_BASIS',
  'EXPENSE',
  'PENDING_OUTBOUND',
  'VOIDED_PURCHASE',
];

// ---------- 年月ヘルパー ----------

/** 前月の {year, month}（既定選択用） */
export function previousYearMonth(now: Date = new Date()): { year: number; month: number } {
  const year = now.getFullYear();
  const month = now.getMonth() + 1; // 1-12
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

/** URL と年月カレンダー共通。部分入力や業務範囲外の年月は採用しない。 */
export function parseTaxReportMonth(raw: string | null): { year: number; month: number } | null {
  if (!raw || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return null;
  const year = parseYearInput(raw.slice(0, 4));
  return year === null ? null : { year, month: Number(raw.slice(5)) };
}

/** 凍結版の確認・再生成・競合復旧から、同じ月の一覧へ戻す。 */
export function taxReportListUrl(year: number, month: number): string {
  return `/tax-reports?month=${year}-${String(month).padStart(2, '0')}`;
}

// エポックガード（非同期レスポンスの陳腐化検出）は画面横断で使うため
// utils/epochGuard.ts に移設した。import 元はそちらを参照すること。

// ---------- 年入力バリデーション ----------

/**
 * 年テキスト入力を検証付きでパースする。
 * 4 桁の数字かつ 2000〜2100 の場合のみ数値を返し、それ以外（部分入力 '2'/'20'/'202' を含む）は null。
 * 部分入力のたびにステータス取得リクエストが発火するのを防ぐゲート。
 */
export function parseYearInput(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d{4}$/.test(text)) return null;
  const year = parseInt(text, 10);
  return year >= 2000 && year <= 2100 ? year : null;
}

// ---------- 生成ボタン状態 ----------

/** 送付後（またはその後の状態）は再生成 = 修正版扱い */
export function isCorrectionPhase(
  status: TaxReportStatusCode | null | undefined,
  correctionRequired: boolean
): boolean {
  return (
    correctionRequired ||
    status === 'SENT' ||
    status === 'CHANGED_AFTER_SENT' ||
    status === 'CORRECTION_GENERATED'
  );
}

export interface GenerateButtonState {
  /** ボタン表示文言 */
  label: string;
  disabled: boolean;
  /** 修正理由テキストエリアを表示すべきか */
  needsReason: boolean;
  /** WARNING あり → 確認ダイアログ（force:true）を経由すべきか */
  needsForce: boolean;
  /** disabled の理由（ツールチップ・補足文言用）。有効時は null */
  disabledReason: string | null;
}

/** 販売伝票が売上記録CSVから欠落する、force 不可の単一ハードゲート。 */
export function hasSaleMissingFromReport(preflight: TaxReportPreflightResult | null): boolean {
  return preflight?.checks.some(
    c => c.code === 'SALE_NOT_IN_REPORT' && c.count > 0
  ) ?? false;
}

/**
 * 前の版を作った後に直した売鉄伝票が在る（預検 19・裁定 261）。送付の印が無くても、作成に訂正理由が要る。
 * 後端 `TaxReportService.SALE_CORRECTED_AFTER_REPORT` と対（後端は理由が無ければ 400 で断る）。
 */
export function hasSaleCorrectedAfterReport(preflight: TaxReportPreflightResult | null): boolean {
  return preflight?.checks.some(
    c => c.code === 'SALE_CORRECTED_AFTER_REPORT' && c.count > 0
  ) ?? false;
}

/** 作成に理由が要るか（送付後の修正版、または前の版の後に売鉄伝票を直している）。画面の入力欄と送信の両方がこれを見る */
export function generateNeedsReason(
  status: TaxReportStatusCode | null | undefined,
  correctionRequired: boolean,
  preflight: TaxReportPreflightResult | null,
): boolean {
  return isCorrectionPhase(status, correctionRequired) || hasSaleCorrectedAfterReport(preflight);
}

/**
 * 生成ボタンの状態を解決する。
 * - 修正フェーズ（送付後）では 修正理由 が必須
 * - 送付前でも、前の版の後に直した売鉄伝票が在れば 修正理由 が必須（釦の名前は「修正版」にしない —— ファイル名も状態も変わらない）
 * - SALE_NOT_IN_REPORT は申告売上の欠落なので生成を無効化する。
 * - それ以外の問題（ERROR/WARNING）は生成を無効化しない。
 *   結果は必ず出し、問題はレビュー画面の確認事項として知らせる。
 *   問題ありのときはラベルと needsForce（確認ダイアログ）で知らせる。
 * - preflight 未実行（null）はボタン有効（クリック時に自動実行する運用）
 */
export function resolveGenerateButton(params: {
  status: TaxReportStatusCode | null;
  correctionRequired: boolean;
  preflight: TaxReportPreflightResult | null;
  correctionReason: string;
  generating: boolean;
}, t?: TaxReportTranslate): GenerateButtonState {
  const { status, correctionRequired, preflight, correctionReason, generating } = params;
  const correction = isCorrectionPhase(status, correctionRequired);
  const needsReason = generateNeedsReason(status, correctionRequired, preflight);
  const copy = (key: GenerateCopyKey, fallback: string) => t ? t(key) : fallback;
  const label = generating
    ? copy('taxReport.generate.generating', '生成中...')
    : correction
      ? copy('taxReport.generate.correction', '修正版を生成')
      : copy('taxReport.generate.threeFiles', '5ファイル生成');
  const hasIssues = preflight != null && preflight.checks.some(c => c.count > 0);
  const missingSales = hasSaleMissingFromReport(preflight);
  const needsForce = hasIssues;
  const issueLabel = generating
    ? label
    : hasIssues
      ? (t ? t('taxReport.generate.withIssues', { label }) : label + '（確認事項あり）')
      : label;

  if (generating) {
    return { label, disabled: true, needsReason, needsForce, disabledReason: copy('taxReport.generate.busyReason', '生成中です') };
  }
  if (missingSales) {
    return {
      label: issueLabel,
      disabled: true,
      needsReason,
      needsForce: false,
      disabledReason: copy(
        'taxReport.generate.saleMissingReason',
        '売上記録に載らない販売伝票を補完してください'
      ),
    };
  }
  if (needsReason && correctionReason.trim() === '') {
    return {
      label: issueLabel,
      disabled: true,
      needsReason: true,
      needsForce,
      disabledReason: copy('taxReport.generate.reasonRequired', '修正理由を入力してください'),
    };
  }
  return { label: issueLabel, disabled: false, needsReason, needsForce, disabledReason: null };
}

// ---------- 事前チェック: 対象伝票の展開 ----------

/** チェック行の伝票番号サンプル（旧バックエンドのフィールド欠落は空配列に正規化） */
export function sampleSlipNosOf(
  check: Pick<TaxReportPreflightCheck, 'sampleSlipNos'>
): number[] {
  return check.sampleSlipNos ?? [];
}

/** 伝票番号 → 取引履歴の検索 URL（/history 側が q を消費して全期間の伝票No検索を行う） */
export function slipHistoryUrl(slipNo: number): string {
  return buildHistoryUrl({ slipNo });
}

/** 展開中チェックコード一覧の開閉トグル（非破壊） */
export function toggleExpandedCode(expanded: readonly string[], code: string): string[] {
  return expanded.includes(code)
    ? expanded.filter(c => c !== code)
    : [...expanded, code];
}

// ---------- mailto URL ----------

/**
 * メールソフト起動用の mailto: URL を組み立てる。
 * - subject / body は encodeURIComponent（改行 \n → %0A、日本語も % エンコード）
 * - to / cc はメールアドレスのためそのまま（RFC 6068 上 '@' は許容）
 * - cc は空なら省略
 */
export function buildMailtoUrl(draft: Pick<TaxReportMailDraft, 'to' | 'cc' | 'subject' | 'body'>): string {
  const params: string[] = [];
  if (draft.cc && draft.cc.trim() !== '') params.push(`cc=${draft.cc.trim()}`);
  params.push(`subject=${encodeURIComponent(draft.subject)}`);
  params.push(`body=${encodeURIComponent(draft.body)}`);
  return `mailto:${draft.to}?${params.join('&')}`;
}

// ---------- ダウンロードファイル名 ----------

/**
 * Content-Disposition ヘッダーからファイル名を取り出す。
 * filename*=UTF-8''... (RFC 5987) を優先し、無ければ filename="..." / filename=...。
 * 取れなければ null。
 */
export function parseContentDispositionFileName(header: string | null | undefined): string | null {
  if (!header) return null;
  const star = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through */
    }
  }
  const quoted = header.match(/filename\s*=\s*"([^"]+)"/);
  if (quoted) return quoted[1];
  const bare = header.match(/filename\s*=\s*([^;\s]+)/);
  if (bare) return bare[1];
  return null;
}

/** フォールバック用ファイル名（Content-Disposition が読めない場合） */
export function fallbackFileName(fileType: TaxReportFileType, year: number, month: number): string {
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const ext = fileType === 'ZIP' ? 'zip' : 'csv';
  return `${TAX_REPORT_FILE_LABELS[fileType]}_${ym}.${ext}`;
}

/** ファイルサイズの人間可読表示（B / KB / MB, 1 位小数） */
export function formatBytes(n: number | null | undefined): string | null {
  if (n == null || n < 0) return null;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

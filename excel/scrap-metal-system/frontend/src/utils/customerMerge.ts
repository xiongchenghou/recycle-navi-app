// ========== F4 顧客統合ウィザード 純関数ヘルパー ==========
// CustomerMergeWizard で共用。統合は取り消し不可のため、
// 事前警告の生成と実行可否判定はここに集約してテストで固定する。

import type { CustomerMergeSide } from '../types';
import type { TranslateParams, TranslationKey } from '../i18n';

/**
 * 統合ウィザードを使えるのは管理員だけ（大王 Q6・後端 `/customers/{id}/merge(-preview)` は ADMIN 限定）。
 * 操作員に出すと押した先で 403 になるので、入口そのものを出さない。権限の本体は後端（ここは見せ方だけ）。
 */
export function canUseMergeWizard(role: string | null | undefined): boolean {
  return role === 'ADMIN';
}

/** 画面から渡す訳し手（`syncHealth.ts` と同じ作法 — util は文案を持たない） */
type MergeTranslate = (key: TranslationKey, params?: TranslateParams) => string;

/**
 * 統合前の警告 1 行。
 *
 * <p>⚠️ <b>文案ではなく i18n のキー</b>を持つ（大王の裁定 2026-09-17
 * 「中英日页面要一定分开」）。2026-09-17 まで日本語の文そのものを返しており、
 * 中文・English の画面にそのまま並んでいた。</p>
 *
 * <p>`text` の側は<b>後端が組み立てた文</b>（`CustomerMergeService` が日本語で返す）。
 * 前端では訳しようがないので、そのまま出すことを型で明示しておく。
 * 🔴 ここを無くすには後端も鍵を返すように変える必要がある（前後端の契約変更・別便）。</p>
 */
export type MergeWarning =
  | { readonly key: TranslationKey; readonly params?: TranslateParams }
  | { readonly text: string };

function yen(n: number | null | undefined): string {
  return `¥${(n ?? 0).toLocaleString()}`;
}

/** 支払条件（既定支払方法 / 締日 / 支払日）のいずれかが設定されているか */
export function hasPaymentTerms(side: CustomerMergeSide | null | undefined): boolean {
  if (!side) return false;
  return (
    side.defaultPaymentMethod != null ||
    side.closingDay != null ||
    side.paymentDay != null
  );
}

/**
 * 統合プレビューで表示する警告文の一覧。
 * - 双方に支払条件がある → 統合先の条件が残る（統合元の条件は破棄）
 * - 統合元に前払残高がある → 統合先に合算される
 * - 統合元に未払買掛金がある → 件数を明示
 * 警告なし（空配列）でも統合自体は可能。
 */
export function mergeConflictSummary(
  source: CustomerMergeSide | null | undefined,
  target: CustomerMergeSide | null | undefined
): MergeWarning[] {
  if (!source || !target) return [];
  const warnings: MergeWarning[] = [];

  if (hasPaymentTerms(source) && hasPaymentTerms(target)) {
    warnings.push({ key: 'customerMerge.warn.paymentTermsKept' });
  }
  if ((source.prepaidBalance ?? 0) > 0) {
    warnings.push({
      key: 'customerMerge.warn.prepaidMerged',
      params: { amount: yen(source.prepaidBalance) },
    });
  }
  if ((source.openPayables ?? 0) > 0) {
    warnings.push({
      key: 'customerMerge.warn.openPayablesCarried',
      params: { count: source.openPayables ?? 0 },
    });
  }

  return warnings;
}

/**
 * プレビューに並べる警告の最終一覧。
 *
 * 後端の merge-preview は conflicts（「統合元は既に統合済みです」など、
 * プレビューの数値からは導けない事実を含む）を返す。返ってきた場合は
 * それを正典として採用し、前端の導出結果とは混ぜない（同じ事実を
 * 二重の文言で並べないため）。conflicts が無い後端でも警告が消えないよう、
 * 未定義のときだけ mergeConflictSummary にフォールバックする。
 */
export function mergeWarnings(
  source: CustomerMergeSide | null | undefined,
  target: CustomerMergeSide | null | undefined,
  backendConflicts?: string[] | null
): MergeWarning[] {
  // 後端が返した文はそのまま出す（前端に訳す材料が無い）
  if (Array.isArray(backendConflicts)) return backendConflicts.map((text) => ({ text }));
  return mergeConflictSummary(source, target);
}

export interface MergeGuardResult {
  ok: boolean;
  /** ok=false のときの理由（**i18n のキー**。ok=true では null） */
  reason: TranslationKey | null;
}

/** 統合実行の可否。理由は必須（監査ログに残るため） */
export function canMerge(
  source: CustomerMergeSide | null | undefined,
  target: CustomerMergeSide | null | undefined,
  reason: string
): MergeGuardResult {
  // ⚠️ 文案ではなく i18n のキーを返す。呼び出し点が t() を通す。
  // 以前は日本語の文を返し、画面側が**同じ 4 分岐をもう一度**書いて訳していた
  // （判断が 2 か所にある形）。2026-09-17 にここへ寄せた。
  if (!target) return { ok: false, reason: 'customerMerge.guard.target' };
  if (!source) return { ok: false, reason: 'customerMerge.guard.source' };
  if (source.id === target.id) return { ok: false, reason: 'customerMerge.guard.same' };
  if (!reason.trim()) return { ok: false, reason: 'customerMerge.guard.reason' };
  return { ok: true, reason: null };
}

/** 最終確認で提示する「実際に起きること」の一覧 */
export const MERGE_EFFECTS: string[] = [
  // ⚠️ 画面に出るのは i18n の `customerMerge.effects.1`。この配列は<b>件数と key にしか使われない</b>
  //    （CustomerMergeWizard の map）。ここだけ直しても操作者は古い約束を読み続ける
  '伝票・買掛金・前払残高・請求書・出荷・本人確認書類・車両の結び付き・連絡先が統合先に移ります',
  '過去の伝票に印字された顧客名は変更されません',
  '旧顧客名・旧車番でも統合先が検索できます',
];

/**
 * movedCounts のキー → 日本語ラベル。
 * キーは後端が付け替えた <strong>DB テーブル名</strong>そのもの
 * （CustomerMergeService の LinkedHashMap の並び順で返る）。
 * 未知キーはキー名のまま表示する — 後端が項目を増やしても件数を落とさない。
 */
export const MOVED_COUNT_LABELS: Record<string, TranslationKey> = {
  slips: 'customerMerge.moved.slips',
  purchase_payables: 'customerMerge.moved.purchase_payables',
  purchase_payments: 'customerMerge.moved.purchase_payments',
  invoices: 'customerMerge.moved.invoices',
  shipments: 'customerMerge.moved.shipments',
  customer_events: 'customerMerge.moved.customer_events',
  customer_billing_rules: 'customerMerge.moved.customer_billing_rules',
  payments: 'customerMerge.moved.payments',
  collection_logs: 'customerMerge.moved.collection_logs',
  customer_prepaid_balances: 'customerMerge.moved.customer_prepaid_balances',
  customer_former_identities: 'customerMerge.moved.customer_former_identities',
  customer_id_documents: 'customerMerge.moved.customer_id_documents',
  customer_id_document_audit: 'customerMerge.moved.customer_id_document_audit',
  customer_id_scan_jobs: 'customerMerge.moved.customer_id_scan_jobs',
  customer_contacts: 'customerMerge.moved.customer_contacts',
  customer_contact_audit: 'customerMerge.moved.customer_contact_audit',
  // V80 来場車両。「この車はこの人」は人が窓口で積み上げた学習なので、
  // 何件動いたかを黙らせない（訳が無いと生のテーブル名が操作者にそのまま出る）。
  // *_folded は「統合先に同じ車の行が既に在って足し込んだ」分 —— 付け替えとは別物なので別の訳語
  vehicle_customer_links_folded: 'customerMerge.moved.vehicle_customer_links_folded',
  vehicle_customer_links: 'customerMerge.moved.vehicle_customer_links',
  customer_portraits: 'customerMerge.moved.customer_portraits',
  // V79 履歴退避の基線。退避スキーマの伝票は 1) の付け替えが届かないので、
  // 「移行前に何回来た客か」だけを統合先へ引き継ぐ
  customer_archived_baseline: 'customerMerge.moved.customer_archived_baseline',
};

/**
 * 「移した件数」ではなく<b>「主担当ではなくなった件数」</b>のキー（V85）。
 *
 * <p>両社に主担当が居ると、`uk_customer_contacts_one_primary` があるので
 * 両方を主担当のままにはできない。後端は<b>統合先の主担当を残し</b>、
 * 統合元の主担当を「主担当ではない連絡先」として移す。
 * これは成功件数ではなく<b>状態が変わった</b>ことなので、成功の列に混ぜない
 * （混ぜると「連絡先が 1 件移りました」と同じ顔で並び、電話の相手が
 * 入れ替わったことが誰にも伝わらない）。</p>
 */
export const PRIMARY_CONTACT_DEMOTED_KEY = 'customer_contacts_primary_demoted';

/**
 * 「移した」ではなく<b>「移せずに統合元へ残った」</b>件数のキー。
 *
 * <p>成功件数の列に混ぜてはいけない。本人確認書類は統合先に同じ面の控えが既に在ると
 * 付け替えられず（`UNIQUE(customer_id, side)`）、窓口の控え写真は統合先の枠が
 * 埋まっているか同じ画像が既に在ると運べず（`UNIQUE(customer_id, sha256)`）、
 * どちらも統合元に残る。統合元はどの画面からも開けなくなるので、これは
 * <b>控えが 1 枚、誰も辿れない場所へ消えた</b>ことを意味する —— 緑の成功トーストの中に
 * 「1件」と並べたら、移せた件数と見分けが付かない。</p>
 */
export const LEFT_ON_SOURCE_KEYS: readonly string[] = [
  'customer_id_documents_left_on_source',
  'customer_portraits_left_on_source',
];

const LEFT_ON_SOURCE_LABELS: Record<string, TranslationKey> = {
  customer_id_documents_left_on_source: 'customerMerge.leftBehind.customer_id_documents_left_on_source',
  customer_portraits_left_on_source: 'customerMerge.leftBehind.customer_portraits_left_on_source',
};

/**
 * 残った<b>理由</b>はキーごとに違う。1 文にまとめると片方が嘘になる —— 身分証は
 * 「統合先に同じ面が既に在る」、控え写真は「枠が埋まっている / 同じ写真が既に在る」。
 * 拾い直す手が変わるので、理由まで含めて言う。
 */
const LEFT_ON_SOURCE_REASONS: Record<string, TranslationKey> = {
  customer_id_documents_left_on_source: 'customerMerge.leftBehindReason.customer_id_documents_left_on_source',
  customer_portraits_left_on_source: 'customerMerge.leftBehindReason.customer_portraits_left_on_source',
};

/** 成功件数として数えてはいけないキー（残置・状態変化）。未知キーは件数として出す方針を崩さない */
const NOT_A_MOVED_COUNT: readonly string[] = [...LEFT_ON_SOURCE_KEYS, PRIMARY_CONTACT_DEMOTED_KEY];

/** 統合成功 Toast 用のサマリー（0 件の項目は省略、全て 0 なら空文字）。残置・状態変化は含めない */
export function formatMovedCounts(
  moved: Record<string, number> | null | undefined,
  t: MergeTranslate
): string {
  if (!moved) return '';
  return Object.entries(moved)
    .filter(([key, n]) => (n ?? 0) > 0 && !NOT_A_MOVED_COUNT.includes(key))
    // 未知のキーは表名のまま出す（後端が表を足したとき「0 件」に見えるより、生の名前が出るほうがよい）
    .map(([key, n]) => t('customerMerge.movedCount', {
      label: MOVED_COUNT_LABELS[key] ? t(MOVED_COUNT_LABELS[key]) : key,
      count: n,
    }))
    .join(' / ');
}

/**
 * 主担当が入れ替わったときの警告文。入れ替わっていなければ null。
 *
 * <p>成功トーストとは<b>別に</b>出す。統合先の担当者一覧を開けば「誰が主担当か」は
 * 見えるが、<b>入れ替わった</b>ことは画面のどこにも出ない —— 法人の窓口は
 * 主担当の電話に掛けるので、黙って変わるのが一番まずい。</p>
 */
export function mergePrimaryContactWarning(
  moved: Record<string, number> | null | undefined
): string | null {
  if (!moved || (moved[PRIMARY_CONTACT_DEMOTED_KEY] ?? 0) <= 0) return null;
  return '統合元の主担当は、統合先に既に主担当が居るため「主担当ではない連絡先」として移りました。'
    + '入れ替える場合は統合先の連絡先で主担当を選び直してください';
}

/**
 * 統合元へ残ってしまったものの警告文。無ければ null。
 *
 * <p>成功トーストとは<b>別に</b>出す。統合は取り消せないので、
 * 「後で拾い直す」ためには残ったことを今その場で知らせるしかない。</p>
 */
export function mergeLeftBehindWarning(
  moved: Record<string, number> | null | undefined,
  t: MergeTranslate
): string | null {
  if (!moved) return null;
  const left = LEFT_ON_SOURCE_KEYS
    .filter((key) => (moved[key] ?? 0) > 0)
    .map((key) => t('customerMerge.leftBehind.line', {
      label: LEFT_ON_SOURCE_LABELS[key] ? t(LEFT_ON_SOURCE_LABELS[key]) : key,
      count: moved[key],
      reason: LEFT_ON_SOURCE_REASONS[key] ? t(LEFT_ON_SOURCE_REASONS[key]) : '',
    }));
  if (left.length === 0) return null;
  return left.join('') + t('customerMerge.leftBehind.suffix');
}

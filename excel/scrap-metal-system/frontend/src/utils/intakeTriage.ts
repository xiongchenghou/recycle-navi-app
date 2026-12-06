import type { IntakeTriageView } from '../api/idDocuments';

/**
 * 「登録が必要な身分証の写し」の見せ方（大王 2026-10-30・D 草稿 v1 FeAGVUxE8oJqwaAcMkRfrQ）。
 * 振り分けそのものは後端 `IntakeTriage` が 1 か所で持つ。ここは<b>理由の語彙 → 札の色と文言の鍵</b>だけ。
 */

/** 文言を持っている理由。これ以外は「要確認」で出す（後端が語彙を足しても行は消えない） */
export const INTAKE_REASONS = [
  'NO_SESSION', 'PLATE_NO_CUSTOMER', 'PLATE_HAS_CUSTOMER', 'NO_CUSTOMER', 'OCR_NOT_DONE',
  'CORPORATE', 'SHARED_DOCUMENT', 'NAME_DIFFERS', 'SURNAME_ONLY', 'DUPLICATE_NAME',
  'OLD_COPY_NOT_KEPT',
] as const;

export type IntakeReason = (typeof INTAKE_REASONS)[number] | 'OTHER';

export function intakeReason(reason: string | null | undefined): IntakeReason {
  return (INTAKE_REASONS as readonly string[]).includes(reason ?? '') ? (reason as IntakeReason) : 'OTHER';
}

/**
 * 札の色: 受付と結び付かない物は琥珀、受付は済んだが確かめが要る物は青。
 * （伝票が使っている「消せない」写しは 2026-11-01 から頁に来ない＝灰の札は無くなった）
 */
export function intakeReasonTone(reason: IntakeReason): 'amber' | 'blue' {
  switch (reason) {
    case 'NO_SESSION':
    case 'PLATE_NO_CUSTOMER':
    case 'PLATE_HAS_CUSTOMER':
    case 'OTHER':
      return 'amber';
    default:
      return 'blue';
  }
}

/**
 * 機械が片付ける件数（自動で挂ける・撮り直しの捨て札・取消／期限切れ／テスト）。
 * 受付がまだ動いている写し（IN_FLIGHT）は片付ける物ではないので数えない。
 */
export function automaticIntakeCount(view: IntakeTriageView | null | undefined): number {
  const a = view?.automatic ?? {};
  return (a.AUTO_ATTACH ?? 0) + (a.RESCAN_DISCARD ?? 0) + (a.DORMANT ?? 0);
}

/**
 * 監査ログの `action` を画面の言葉へ。
 *
 * <p>大王の要望（2026-08-09）:「流水也需要正确体现交易过程」。
 * `slip_audit_log` は 10 種類以上の動作を記録し続けていたが、
 * <b>読む口が無く画面にも出ていなかった</b>。出すにあたって
 * `LEDGER_CONFIRM` のような内部名をそのまま並べても帳簿にならないので、ここで訳す。</p>
 *
 * <p>判断を JSX に置かない（CLAUDE.md「並行窓口の作法」⑦）。
 * この画面には描画テストが無いので、ここで vitest に守らせる。</p>
 */

import { PAYMENT_CONFIRM_ACTION_LABEL, PAYMENT_CONFIRM_CANCEL_LABEL } from './slipStatusLabels';
import type { TranslationKey } from '../i18n/types';

/** 画面に出す色味。作廃系だけ赤、他は中性（配色憲法②: 語義色は語義のためだけに使う） */
export type AuditTone = 'neutral' | 'danger';

export interface AuditFace {
  label: string;
  tone: AuditTone;
}

const FACES: Readonly<Record<string, AuditFace>> = {
  CREATE: { label: '作成', tone: 'neutral' },
  UPDATE: { label: '修正', tone: 'neutral' },
  PRINT: { label: '印刷', tone: 'neutral' },
  CANCEL_PRINT: { label: '印刷取消', tone: 'danger' },
  // 訂正のため編集に戻す（裁定 362・記入済みなら出納帳の取消も同時）
  REOPEN_FOR_EDIT: { label: '編集に戻す（訂正）', tone: 'danger' },
  // 受け取る前に刷った伝票へ、後から受け取った署名を足した新しい印刷の版（Q-20260927-10）
  SIGNATURE_ADDED: { label: '署名追加', tone: 'neutral' },
  LEDGER_CONFIRM: { label: PAYMENT_CONFIRM_ACTION_LABEL, tone: 'neutral' },
  CANCEL_LEDGER: { label: PAYMENT_CONFIRM_CANCEL_LABEL, tone: 'danger' },
  VOID: { label: '取消（作廃）', tone: 'danger' },
  RESTORE: { label: '復元', tone: 'neutral' },
  PERMANENT_DELETE: { label: '完全削除', tone: 'danger' },
  VBA_UPDATE: { label: 'VBA から更新', tone: 'neutral' },
  // 23 文字。V43 で列を 20→40 に広げるまで**書き込みに失敗して静かに消えていた**
  VBA_UPDATE_AFTER_LEDGER: { label: 'VBA から更新（記入後）', tone: 'danger' },
  // ↓ 2026-11-11 実画面で内部名のまま出ていた 11 種（後端 SlipAuditActionLabelParityTest が書く側と突き合わせる）
  CORRECT_SLIP_TYPE: { label: '取引区分を訂正', tone: 'neutral' },
  REASSIGN_CUSTOMER: { label: 'お客様を付け替え', tone: 'neutral' },
  PHOTO_ADD: { label: '写真を追加', tone: 'neutral' },
  PHOTO_DELETE: { label: '写真を削除', tone: 'neutral' },
  SALE_CONFIRM: { label: '売上に計上', tone: 'neutral' },
  CANCEL_SALE_CONFIRM: { label: '売上計上を取消', tone: 'danger' },
  SALE_CORRECT: { label: '売りの明細を量り直し', tone: 'neutral' },
  SALE_CHECK: { label: '売鉄記録で確認済', tone: 'neutral' },
  SALE_UNCHECK: { label: '売鉄記録の確認を外す', tone: 'neutral' },
  // 売鉄記録 第 3 便 B: 税理士資料を作った月の伝票を、分かった上で直す（裁定 261）
  SALE_TAX_ACK: { label: '税理士資料の作成後に直すことを確認', tone: 'neutral' },
  // 商品の統合（裁定 284〔仮番〕）: 明細の品名・分類だけ付け替える。重量・金額は動かない
  PRODUCT_MERGE: { label: '品名を統合先へ付け替え', tone: 'neutral' },
  PRODUCT_UNMERGE: { label: '商品の統合を元に戻した', tone: 'neutral' },
  VBA_CUSTOMER_AMBIGUOUS: { label: 'VBA 同期（お客様を特定できず）', tone: 'danger' },
  VBA_SALE_FLIP_BLOCKED: { label: 'VBA の売り反転を止めた', tone: 'danger' },
  SALE_PAYMENT_VOID: { label: '売りの入金を取消', tone: 'danger' },
  SALE_PAYMENT_FEE: { label: '売りの残りを振込手数料として締めた', tone: 'neutral' },
  SALE_PAYMENT_REALLOC: { label: '売りの入金の充て先を直した', tone: 'neutral' },
  CHANGE_PAYMENT_METHOD: { label: '支払方法を変更', tone: 'neutral' },
  // Excel v4: 別の端末の変更を見た上で「自分の内容で上書き」を選んだ（裁定 2026-11-17）
  EXCEL_FORCE_OVERWRITE: { label: 'Excel で上書き（他の変更を置き換え）', tone: 'danger' },
  // 本人確認書の PDF を出した（1 枚・期間でまとめて・探して選ぶ）。後端は SQL で直接書く（2026-11-21 内部名のまま出ていた）
  HONNIN_PRINT: { label: '本人確認書を出力', tone: 'neutral' },
};

/**
 * 画面（三語）に出す訳の鍵。🔴 <b>取引履歴の「この伝票の経過」はこちらを読む</b>（FACES は色の出どころ）。
 *
 * <p>2026-11-11: 以前は同じ表が TransactionHistory.tsx の中にもう 1 つあり、11 種で止まっていた。
 * 署名追加・写真・付け替え・区分訂正・売りの計上などが<b>内部名のまま</b>画面に出ていた（実画面で確認）。
 * 表はここ 1 つにし、後端 SlipAuditActionLabelParityTest が「書く側の action が全部ここに在る」を守る。</p>
 */
export const AUDIT_ACTION_LABEL_KEYS: Readonly<Record<string, TranslationKey>> = {
  CREATE: 'history.audit.create',
  UPDATE: 'history.audit.update',
  PRINT: 'history.audit.print',
  CANCEL_PRINT: 'history.audit.cancelPrint',
  REOPEN_FOR_EDIT: 'history.audit.reopenForEdit',
  SIGNATURE_ADDED: 'history.audit.signatureAdded',
  LEDGER_CONFIRM: 'history.audit.ledgerConfirm',
  CANCEL_LEDGER: 'history.audit.cancelLedger',
  VOID: 'history.audit.void',
  RESTORE: 'history.audit.restore',
  PERMANENT_DELETE: 'history.audit.deletePermanent',
  VBA_UPDATE: 'history.audit.vbaUpdate',
  VBA_UPDATE_AFTER_LEDGER: 'history.audit.vbaUpdateAfterLedger',
  CORRECT_SLIP_TYPE: 'history.audit.correctSlipType',
  REASSIGN_CUSTOMER: 'history.audit.reassignCustomer',
  PHOTO_ADD: 'history.audit.photoAdd',
  PHOTO_DELETE: 'history.audit.photoDelete',
  SALE_CONFIRM: 'history.audit.saleConfirm',
  CANCEL_SALE_CONFIRM: 'history.audit.cancelSaleConfirm',
  SALE_CORRECT: 'history.audit.saleCorrect',
  SALE_CHECK: 'history.audit.saleCheck',
  SALE_UNCHECK: 'history.audit.saleUncheck',
  SALE_TAX_ACK: 'history.audit.saleTaxAck',
  PRODUCT_MERGE: 'history.audit.productMerge',
  PRODUCT_UNMERGE: 'history.audit.productUnmerge',
  VBA_CUSTOMER_AMBIGUOUS: 'history.audit.vbaCustomerAmbiguous',
  VBA_SALE_FLIP_BLOCKED: 'history.audit.vbaSaleFlipBlocked',
  SALE_PAYMENT_VOID: 'history.audit.salePaymentVoid',
  SALE_PAYMENT_FEE: 'history.audit.salePaymentFee',
  SALE_PAYMENT_REALLOC: 'history.audit.salePaymentRealloc',
  CHANGE_PAYMENT_METHOD: 'history.audit.changePaymentMethod',
  EXCEL_FORCE_OVERWRITE: 'history.audit.excelForceOverwrite',
  HONNIN_PRINT: 'history.audit.honninPrint',
};

/** 画面の言語で。知らない action は潰さずそのまま出す（下の auditActionFace と同じ方針） */
export function auditActionLabel(action: string, t: (key: TranslationKey) => string): string {
  const key = AUDIT_ACTION_LABEL_KEYS[action];
  return key ? t(key) : action;
}

/**
 * 知らない action は**そのまま出す**（隠さない）。
 * 訳せないものを「不明」に潰すと、新しい動作が増えたときに画面から消える。
 */
export function auditActionFace(action: string): AuditFace {
  return FACES[action] ?? { label: action, tone: 'neutral' };
}

/**
 * 操作者。2026-11-11 より前の印刷・復元などの行は `logAction(..., null)` で書かれており
 * **誰がやったか残っていない**（以後は SlipService.requestOperatorName() が名前を残す）。
 * 空欄にすると「データが壊れている」ように見えるので明示的に「—」を出す。
 */
export function auditOperator(operatorName?: string | null): string {
  const n = (operatorName || '').trim();
  return n || '—';
}

/** `2026-08-14T13:55:21.032451` → `08/14 13:55` */
export function auditTime(createdAt?: string | null): string {
  if (!createdAt) return '';
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

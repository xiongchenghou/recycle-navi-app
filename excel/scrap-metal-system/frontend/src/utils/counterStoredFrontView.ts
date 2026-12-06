import type { TranslationKey } from '../i18n/types';
import type { StoredFrontQualification } from './counterStoredFront';

/**
 * 旧写し（保管済み証件の表）を今回の受付に使えるかを、受付の帯の「色・一言の理由・押せる釦」に直す。
 *
 * <p><b>資格の判定はしない。</b>使えるかどうかは後端の {@code eligible} が唯一の権威で、ここは
 * その結果と {@code reason} を画面の言葉へ置き換えるだけ（REQ-20261005-07）。期限切れを
 * 「使えない」にする、未知の理由を「使える」にする —— どちらも判定の変更なのでしない。</p>
 *
 * <p>理由ごとの釦は「その理由で実際に意味のある次の一手」だけ。今回の証件が既にある・法人や
 * 販売の受付のように読み取りが答えにならない場合は、読み取りへ誘わない。</p>
 */
export type StoredFrontTone = 'ok' | 'warn' | 'bad' | 'info';
/** adopt＝同じご本人として採用 / check＝後端へ問い直す / scan＝iPad の読み取りへ戻す / dismiss＝帯を閉じる /
 *  visualAdopt＝目視照合（大王 2026-10-10 v3）: 厳密には使えない写しを、操作員が写しの顔を見て同じ方と判断して採用する */
export type StoredFrontAction = 'adopt' | 'check' | 'scan' | 'dismiss' | 'visualAdopt';

export type StoredFrontState =
  | { kind: 'loading' }
  /** GET が通信・不明の失敗。資格は分からない */
  | { kind: 'loadFailed' }
  /**
   * 旧写し・受付の版が変わった（後端 409 STORED_DOCUMENT_CHANGED）。受付が終わった 409（COUNTER_SESSION_CLOSED）はここへ来ない ——
   * 帯ごと黙って閉じる（Q-20261009-05 E1）。🔴 後端の一文は出さない（一画面一言語・日本語の原文が中文画面へ混ざっていた）
   */
  | { kind: 'sourceChanged' }
  /** 元の操作員・元のタブではない（後端 403） */
  | { kind: 'forbidden' }
  /** 採用の POST が結果不明。盲目的に再送しない */
  | { kind: 'uncertain' }
  | { kind: 'qualified'; q: StoredFrontQualification };

export interface StoredFrontView {
  tone: StoredFrontTone;
  title: TranslationKey;
  detail?: TranslationKey;
  /** 先頭が主たる釦 */
  actions: StoredFrontAction[];
  /** 対応表に無い理由。符号のまま小さく出し、問い合わせの手掛かりにする */
  unknownReason?: string;
  /** 写しの写真（顔を見るため・押すと拡大）を出すか。使える写し・目視で代えられる写しだけ */
  photo?: boolean;
}

type ReasonGroup = 'current' | 'ocrNotDone' | 'incomplete' | 'ocrInvalid' | 'notReviewed' | 'reviewStale'
  | 'image' | 'testDocument' | 'testCustomer' | 'customerChanged' | 'notPersonal' | 'accountMissing'
  | 'notCorporate' | 'driverNotChosen' | 'driverNotOfCompany' | 'driverNameUnknown' | 'driverPersonMismatch'
  | 'driverBirthUnverified' | 'driverBirthMismatch' | 'rescanStarted' | 'expired' | 'expiryUnknown' | 'profileIncomplete';

/**
 * 後端 CounterStoredFrontDocumentService の reason 全量（個人 2026-10-05 main 16d08f1f・司機 2026-10-09 で実読）。NO_STORED_FRONT は帯を出さない。
 * 突き合わせは後端の StoredFrontReasonFrontEndParityTest（*Reason 関数の return を全部読む）。
 */
export const STORED_FRONT_REASON_GROUP: Readonly<Record<string, ReasonGroup>> = {
  CURRENT_DOCUMENT_EXISTS: 'current',
  OCR_NOT_DONE: 'ocrNotDone',
  IDENTITY_MATERIAL_INCOMPLETE: 'incomplete',
  OCR_MATERIAL_INVALID: 'ocrInvalid',
  MATERIAL_NOT_REVIEWED: 'notReviewed',
  REVIEW_VERSION_UNKNOWN: 'reviewStale',
  REVIEW_STALE_FOR_CURRENT_MATERIAL: 'reviewStale',
  IMAGE_MISSING_OR_OVERSIZED: 'image',
  IMAGE_SIZE_MISMATCH: 'image',
  IMAGE_DIGEST_MISMATCH: 'image',
  IMAGE_UNREADABLE: 'image',
  TEST_DOCUMENT_IN_LIVE: 'testDocument',
  TEST_CUSTOMER_IN_LIVE: 'testCustomer',
  CUSTOMER_CHANGED: 'customerChanged',
  NOT_PERSONAL_CUSTOMER: 'notPersonal',
  NOT_PERSONAL_RECEPTION: 'notPersonal',
  ACCOUNT_CONTEXT_MISSING: 'accountMissing',
  // 司機の直接署名（法人の担当者の旧写し）
  NOT_CORPORATE_CUSTOMER: 'notCorporate',
  NOT_CORPORATE_RECEPTION: 'notCorporate',
  DRIVER_NOT_CHOSEN: 'driverNotChosen',
  DRIVER_NOT_OF_COMPANY: 'driverNotOfCompany',
  DRIVER_DOCUMENT_NAME_UNKNOWN: 'driverNameUnknown',
  DRIVER_DOCUMENT_PERSON_MISMATCH: 'driverPersonMismatch',
  DRIVER_BIRTH_UNVERIFIED: 'driverBirthUnverified',
  DRIVER_DOCUMENT_BIRTH_MISMATCH: 'driverBirthMismatch',
  RESCAN_OR_MANUAL_STARTED: 'rescanStarted',
  // 大王 2026-10-12「过期的要重新扫」「没有姓名，没有地址，都要扫描」
  FRONT_EXPIRED: 'expired',
  FRONT_EXPIRY_UNKNOWN: 'expiryUnknown',
  MASTER_PROFILE_INCOMPLETE: 'profileIncomplete',
};

const GROUP_VIEW: Readonly<Record<ReasonGroup, Pick<StoredFrontView, 'tone' | 'title' | 'detail' | 'actions'>>> = {
  // 今回の証件が既に届いている。旧写しは要らないので読み取りへ誘わない
  current: { tone: 'info', title: 'storedFront.reason.current', actions: ['dismiss'] },
  ocrNotDone: { tone: 'bad', title: 'storedFront.reason.ocrNotDone', detail: 'storedFront.next.scan', actions: ['scan', 'check'] },
  incomplete: { tone: 'bad', title: 'storedFront.reason.incomplete', detail: 'storedFront.next.scan', actions: ['scan'] },
  ocrInvalid: { tone: 'bad', title: 'storedFront.reason.ocrInvalid', detail: 'storedFront.next.scan', actions: ['scan'] },
  // 未確認は「壊れている」ではない。既存の確認経路（顧客の証明書）で済めば使える
  notReviewed: { tone: 'warn', title: 'storedFront.reason.notReviewed', detail: 'storedFront.next.review', actions: ['scan', 'check'] },
  reviewStale: { tone: 'warn', title: 'storedFront.reason.reviewStale', detail: 'storedFront.next.review', actions: ['scan', 'check'] },
  image: { tone: 'bad', title: 'storedFront.reason.image', detail: 'storedFront.next.scan', actions: ['scan'] },
  expired: { tone: 'bad', title: 'storedFront.reason.expired', detail: 'storedFront.next.scanExpired', actions: ['scan'] },
  expiryUnknown: { tone: 'bad', title: 'storedFront.reason.expiryUnknown', detail: 'storedFront.next.scan', actions: ['scan'] },
  profileIncomplete: { tone: 'bad', title: 'storedFront.reason.profileIncomplete', detail: 'storedFront.next.scan', actions: ['scan'] },
  testDocument: { tone: 'bad', title: 'storedFront.reason.testDocument', detail: 'storedFront.next.scan', actions: ['scan'] },
  testCustomer: { tone: 'bad', title: 'storedFront.reason.testCustomer', detail: 'storedFront.next.scan', actions: ['scan'] },
  customerChanged: { tone: 'bad', title: 'storedFront.reason.customerChanged', detail: 'storedFront.next.reselect', actions: ['dismiss'] },
  // 法人・販売の受付では旧写しの仕組み自体が対象外。読み取りの要否は通常の受付が決める
  notPersonal: { tone: 'info', title: 'storedFront.reason.notPersonal', actions: ['dismiss'] },
  accountMissing: { tone: 'bad', title: 'storedFront.reason.accountMissing', detail: 'storedFront.next.scan', actions: ['scan'] },
  // 法人でない客・法人の買取でない受付：読み取りは答えにならない（客の区分か受付を直すのが先）
  notCorporate: { tone: 'info', title: 'storedFront.reason.notCorporate', actions: ['dismiss'] },
  // PC で司機を選べば資格は変わる。選んだ後に問い直す
  driverNotChosen: { tone: 'warn', title: 'storedFront.reason.driverNotChosen', detail: 'storedFront.next.chooseDriver', actions: ['check'] },
  driverNotOfCompany: { tone: 'bad', title: 'storedFront.reason.driverNotOfCompany', detail: 'storedFront.next.chooseDriver', actions: ['dismiss'] },
  driverNameUnknown: { tone: 'bad', title: 'storedFront.reason.driverNameUnknown', detail: 'storedFront.next.scan', actions: ['scan'] },
  driverPersonMismatch: { tone: 'bad', title: 'storedFront.reason.driverPersonMismatch', detail: 'storedFront.next.scan', actions: ['scan'] },
  driverBirthUnverified: { tone: 'warn', title: 'storedFront.reason.driverBirthUnverified', detail: 'storedFront.next.scan', actions: ['scan', 'check'] },
  driverBirthMismatch: { tone: 'bad', title: 'storedFront.reason.driverBirthMismatch', detail: 'storedFront.next.scan', actions: ['scan'] },
  // 今回の読み取り・手入力が既に始まっている。旧写しへ戻さない
  rescanStarted: { tone: 'info', title: 'storedFront.reason.rescanStarted', actions: ['dismiss'] },
};

function eligibleView(q: StoredFrontQualification): StoredFrontView {
  // 期限の扱いは既存の取引確認のまま。ここで「期限切れは不可」を新設しない
  if (q.expiryState === 'VALID' && q.expiresOn)
    return { tone: 'ok', title: 'storedFront.usable', detail: 'storedFront.usableDetail', actions: ['adopt', 'scan'], photo: true };
  if (q.expiryState === 'EXPIRED')
    return { tone: 'warn', title: 'storedFront.usableExpired', detail: 'storedFront.expiryRule', actions: ['adopt', 'scan'], photo: true };
  return { tone: 'warn', title: 'storedFront.usableExpiryUnknown', detail: 'storedFront.expiryRule', actions: ['adopt', 'scan'], photo: true };
}

/**
 * 目視照合（v3）で代えられる理由の帯。前端でも理由の群で二重に絞る（後端の visualAdoptable だけを信じて、
 * 画像の破損・人違いの写しに目視の釦を出さない）。主たる釦（先頭）は読み取り —— Enter の反射で目視を飛ばさない。
 */
const VISUAL_TITLE: Partial<Record<ReasonGroup, TranslationKey>> = {
  notReviewed: 'storedFront.visual.notReviewed',
  reviewStale: 'storedFront.visual.notReviewed',
  driverBirthUnverified: 'storedFront.visual.driverBirth',
};

/**
 * 帯に出す内容。{@code null} は「帯を出さない」：旧写しが無い（読み取りが通常の流れ）か、
 * 既に採用済み（呼び出し側が採用済みとして閉じる）。
 */
export function storedFrontView(state: StoredFrontState): StoredFrontView | null {
  switch (state.kind) {
    case 'loading': return { tone: 'info', title: 'storedFront.loading', actions: [] };
    case 'loadFailed': return { tone: 'warn', title: 'storedFront.loadFailed', detail: 'storedFront.next.checkOrScan', actions: ['check', 'scan'] };
    case 'sourceChanged': return { tone: 'warn', title: 'storedFront.sourceChanged', actions: ['check', 'scan'] };
    case 'forbidden': return { tone: 'bad', title: 'storedFront.forbidden', actions: ['dismiss'] };
    case 'uncertain': return { tone: 'warn', title: 'storedFront.uncertain', actions: ['check', 'scan'] };
    case 'qualified': {
      const { q } = state;
      if (q.alreadyAdopted) return null;
      if (q.eligible) return eligibleView(q);
      if (q.reason === 'NO_STORED_FRONT') return null;
      const group = q.reason ? STORED_FRONT_REASON_GROUP[q.reason] : undefined;
      const visualTitle = group && q.visualAdoptable === true ? VISUAL_TITLE[group] : undefined;
      if (visualTitle) return { tone: 'warn', title: visualTitle, detail: 'storedFront.visual.detail', actions: ['scan', 'visualAdopt'], photo: true };
      if (group) return { ...GROUP_VIEW[group] };
      // 未知・空の理由：使える扱いにはしない。符号を残し、読み取りと問い直しを出す
      return { tone: 'bad', title: 'storedFront.reason.unknown', detail: 'storedFront.next.scan',
        actions: ['scan', 'check'], unknownReason: q.reason || '—' };
    }
  }
}

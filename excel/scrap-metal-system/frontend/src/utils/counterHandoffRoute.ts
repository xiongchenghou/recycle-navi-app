import type { TranslationKey } from '../i18n/types';

/**
 * 「OCR へ渡す」を押す<b>前に</b>、iPad がどの道を通るかを釦に書く（裁定349〔仮番〕・大王 2026-12-06・D 草稿 ULHYW7EgN6ofzyHpDpmnWs）。
 *
 * <p>大王「我选老客户和输入新客户时，交给OCR的按钮没有变化…每次都像是开盲盒一样」。
 * iPad の道は渡した後に後端（`CounterStoredFrontDocumentService.qualification`）が決めていたので、
 * 押す前には誰も知らなかった。後端は同じ判断を押す前にも返す（`GET /counter/handoff-preview`）。
 * ここは<b>その答えを字に直すだけ</b>で、自分では判断しない（釦と実際が食い違わないため・卡答 ②）。</p>
 *
 * <p>判らない（取得中・断網・別の客の答え）は {@code null} ＝ 釦は今までどおり「OCR へ渡す」だけ。営業は止めない。</p>
 */
export type HandoffRoute = 'CONFIRM' | 'SCAN' | 'COMPANY' | 'DETAILS';
export type HandoffChip = 'NO_PHONE' | 'EXPIRED' | 'EXPIRY_UNKNOWN' | 'UNVERIFIED' | 'NO_ADDRESS';

/** 後端 `CounterStoredFrontDocumentService.preview` の返り */
export interface HandoffPreview {
  customerId: number | null;
  testMode: boolean;
  eligible: boolean;
  reason?: string | null;
  phonePresent?: boolean | null;
}

export const HANDOFF_ROUTE_LABEL: Readonly<Record<HandoffRoute, TranslationKey>> = {
  CONFIRM: 'counterHandoff.route.CONFIRM',
  SCAN: 'counterHandoff.route.SCAN',
  COMPANY: 'counterHandoff.route.COMPANY',
  DETAILS: 'counterHandoff.route.DETAILS',
};

export const HANDOFF_CHIP_LABEL: Readonly<Record<HandoffChip, TranslationKey>> = {
  NO_PHONE: 'counterHandoff.chip.NO_PHONE',
  EXPIRED: 'counterHandoff.chip.EXPIRED',
  EXPIRY_UNKNOWN: 'counterHandoff.chip.EXPIRY_UNKNOWN',
  UNVERIFIED: 'counterHandoff.chip.UNVERIFIED',
  NO_ADDRESS: 'counterHandoff.chip.NO_ADDRESS',
};

/**
 * 写しを使えない理由 → 小札（卡答: 期限切れ／期限不明／未確認／住所なし の 4 つに分ける）。
 * 理由の無い（＝使える）ときは undefined。知らない理由は「未確認」へ倒す（使える扱いにはしない）。
 */
export function reuseChipForReason(reason: string | null | undefined): HandoffChip | undefined {
  if (!reason) return undefined;
  if (reason === 'FRONT_EXPIRED') return 'EXPIRED';
  if (reason === 'FRONT_EXPIRY_UNKNOWN') return 'EXPIRY_UNKNOWN';
  if (reason === 'MASTER_PROFILE_INCOMPLETE') return 'NO_ADDRESS';
  return 'UNVERIFIED';
}

/** 一度でも OCR で読んだ写しがある（＝「再」読取）か。写しが無い・選んでいないは初めての読取 */
export function reuseChipIsReread(reason: string | null | undefined): boolean {
  return !!reason && reason !== 'NO_STORED_FRONT' && reason !== 'NO_CUSTOMER';
}

export function resolveHandoffRoute(input: {
  slipType?: string | null;
  /** 開単の区分（`counterCustomerKind`）。法人は会社名の確認から（裁定 119） */
  kind?: string | null;
  customerId?: number | null;
  /** 送り先がテストの回か。答えの testMode と違えば使わない */
  testMode: boolean;
  preview?: HandoffPreview | null;
}): { route: HandoffRoute; chip?: HandoffChip } | null {
  if (input.slipType === 'SALE') return { route: 'DETAILS' };
  if (input.kind === 'CORPORATE') return { route: 'COMPANY' };
  // 客を選んでいない（新客・手打ちの名前）＝ iPad は証件を読む
  if (input.customerId == null) return { route: 'SCAN' };
  const p = input.preview;
  // 取得中・失敗・別の客や別の回の答えは使わない（推測で書かない）
  if (!p || p.customerId !== input.customerId || p.testMode !== input.testMode) return null;
  if (p.eligible) return p.phonePresent === false ? { route: 'CONFIRM', chip: 'NO_PHONE' } : { route: 'CONFIRM' };
  // 後端が「個人でない」と言う客は区分の提示が別に出る。道は会社名確認ではないので小札なしで読む
  if (p.reason === 'NOT_PERSONAL_CUSTOMER') return { route: 'SCAN' };
  return { route: 'SCAN', chip: reuseChipForReason(p.reason) };
}

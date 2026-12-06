import type { PriceCenterDisplayMode, PriceCenterSyncStatus, ProductPriceCenterItem } from '../api/priceCenter';
import type { TranslateParams, TranslationKey } from '../i18n';

type PriceCenterTranslate = (key: TranslationKey, params?: TranslateParams) => string;

function translated(
  t: PriceCenterTranslate | undefined,
  key: TranslationKey,
  fallback: string,
  params?: TranslateParams,
): string {
  return t ? t(key, params) : fallback;
}

/**
 * V67 官网価格センター: 展示方式・区間・逐品同期状態の純関数群。
 * 「判断は JSX に直書きしない」規約に従い、ProductPriceCenterPage の分岐はここへ置く。
 */

export const DISPLAY_MODE_OPTIONS: ReadonlyArray<{ value: PriceCenterDisplayMode; label: string }> = [
  { value: 'reference', label: '参考価格（参考 ¥X）' },
  { value: 'highest', label: '最高価格（最高 ¥X）' },
  { value: 'range', label: '区間（¥下限〜¥上限）' },
  { value: 'quote', label: '要相談（価格非表示）' },
];

export function normalizeDisplayMode(mode: string | null | undefined): PriceCenterDisplayMode {
  return mode === 'highest' || mode === 'range' || mode === 'quote' ? mode : 'reference';
}

export type DisplayModeDraft = {
  displayMode: PriceCenterDisplayMode;
  priceLow: string;
  priceHigh: string;
};

/** range の下書き検証。問題なければ null、あれば利用者向けメッセージ。 */
export function displayModeDraftError(draft: DisplayModeDraft, t?: PriceCenterTranslate): string | null {
  if (draft.displayMode !== 'range') return null;
  const low = Number(draft.priceLow);
  const high = Number(draft.priceHigh);
  if (draft.priceLow.trim() === '' || draft.priceHigh.trim() === ''
    || !Number.isInteger(low) || !Number.isInteger(high)) {
    return translated(t, 'priceCenter.validation.rangeRequired', '区間の下限と上限を整数で入力してください。');
  }
  if (low < 1 || high > 99_999_999 || high < low) {
    return translated(t, 'priceCenter.validation.rangeInvalid', '区間は1〜99,999,999の整数で、下限≦上限で入力してください。');
  }
  return null;
}

/** PATCH に載せる三点セット。range 以外は区間 null（送信は常に三つ一体）。 */
export function displayModePatch(draft: DisplayModeDraft): {
  displayMode: PriceCenterDisplayMode;
  priceLow: number | null;
  priceHigh: number | null;
} | null {
  if (displayModeDraftError(draft) != null) return null;
  return {
    displayMode: draft.displayMode,
    priceLow: draft.displayMode === 'range' ? Number(draft.priceLow) : null,
    priceHigh: draft.displayMode === 'range' ? Number(draft.priceHigh) : null,
  };
}

/** 官网でどう見えるかのプレビュー文言（下書きベース）。 */
export function websitePreviewText(
  draft: DisplayModeDraft, price: number, unit: string, t?: PriceCenterTranslate,
): string {
  const yen = (value: number) => `¥${value.toLocaleString('ja-JP')}`;
  switch (draft.displayMode) {
    case 'quote':
      return translated(t, 'priceCenter.preview.quote', '要相談（価格は表示されません）');
    case 'range': {
      const low = Number(draft.priceLow);
      const high = Number(draft.priceHigh);
      if (displayModeDraftError(draft) != null) return translated(t, 'priceCenter.preview.rangeRequired', '区間を入力してください');
      return `${yen(low)}〜${yen(high)}/${unit}`;
    }
    case 'highest':
      return Number.isInteger(price) && price > 0
        ? translated(t, 'priceCenter.preview.highest', `最高 ${yen(price)}/${unit}`, { price: yen(price), unit })
        : translated(t, 'priceCenter.preview.priceRequired', '価格を入力してください');
    default:
      return Number.isInteger(price) && price > 0
        ? translated(t, 'priceCenter.preview.reference', `参考 ${yen(price)}/${unit}`, { price: yen(price), unit })
        : translated(t, 'priceCenter.preview.priceRequired', '価格を入力してください');
  }
}

/** 官网回执（現在官网に出ている値）の表示文言。 */
export function websiteCurrentText(item: ProductPriceCenterItem, t?: PriceCenterTranslate): string {
  if (item.websitePriceLow == null && item.websiteDisplayMode == null) {
    return translated(t, 'priceCenter.current.unavailable', '未取得');
  }
  const mode = normalizeDisplayMode(item.websiteDisplayMode);
  const yen = (value: number) => `${value.toLocaleString('ja-JP')}円`;
  if (mode === 'quote') return translated(t, 'priceCenter.current.quote', '要相談（価格非表示）');
  if (mode === 'range' && item.websitePriceLow != null && item.websitePriceHigh != null) {
    return `${yen(item.websitePriceLow)}〜${yen(item.websitePriceHigh)}/${item.unit}`;
  }
  return item.websitePriceLow == null
    ? translated(t, 'priceCenter.current.unavailable', '未取得')
    : `${yen(item.websitePriceLow)}/${item.unit}`;
}

const MISMATCH_TEXT: Record<string, { key: TranslationKey; fallback: string }> = {
  PRICE_MISMATCH: { key: 'priceCenter.sync.priceMismatch', fallback: '价格与官网不一致' },
  RANGE_MISMATCH: { key: 'priceCenter.sync.rangeMismatch', fallback: '区间与官网不一致' },
  DISPLAY_MODE_MISMATCH: { key: 'priceCenter.sync.modeMismatch', fallback: '展示方式未生效' },
  STATE_MISMATCH: { key: 'priceCenter.sync.stateMismatch', fallback: '公开状态与官网不一致' },
  SORT_ORDER_MISMATCH: { key: 'priceCenter.sync.orderMismatch', fallback: '排序未生效' },
  UNIT_MISMATCH: { key: 'priceCenter.sync.unitMismatch', fallback: '单位与官网不一致' },
  MISSING_RECEIPT: { key: 'priceCenter.sync.missingReceipt', fallback: '官网未回执' },
};

const REASON_TEXT: Record<string, { key: TranslationKey; fallback: string }> = {
  active: { key: 'priceCenter.sync.synced', fallback: '已同步' },
  requested_inactive: { key: 'priceCenter.sync.unpublished', fallback: '已下架' },
  inactive_source: { key: 'priceCenter.sync.inactiveHidden', fallback: '内部停用，官网隐藏' },
  invalid_price: { key: 'priceCenter.sync.invalidHidden', fallback: '价格无效，官网隐藏' },
};

/**
 * 行級の同期文言（V67 隔離）。商品自身の逐品検証結果を最優先し、
 * 全局 RETRYING で全行を「待重试」に巻き込む旧挙動は廃止。
 * 回执が一度も無い商品だけ全局状態へ回落する。
 */
export function itemSyncText(
  item: ProductPriceCenterItem,
  status: PriceCenterSyncStatus,
  t?: PriceCenterTranslate,
): string {
  if (item.projectionState === 'MISMATCH') {
    const message = MISMATCH_TEXT[item.mismatchCode ?? ''];
    return message
      ? translated(t, message.key, message.fallback)
      : translated(t, 'priceCenter.sync.genericMismatch', '与官网不一致');
  }
  if (item.websiteReasonCode) {
    const message = REASON_TEXT[item.websiteReasonCode];
    return message
      ? translated(t, message.key, message.fallback)
      : translated(t, 'priceCenter.sync.pendingState', '状态待确认');
  }
  if (status === 'RETRYING') return translated(t, 'priceCenter.sync.pendingWebsite', '待官网确认');
  if (status !== 'CONFIRMED') return translated(t, 'priceCenter.sync.confirming', '同步确认中');
  return translated(t, 'priceCenter.sync.pendingState', '状态待确认');
}

/** 「同步异常」フィルタの述語（全局 CONFIRMED の門は撤廃）。 */
export function isSyncTrouble(item: ProductPriceCenterItem): boolean {
  return item.projectionState === 'MISMATCH'
    || item.websiteReasonCode === 'inactive_source'
    || item.websiteReasonCode === 'invalid_price';
}

/** 全局バッジ。逐品失配があるときは CONFIRMED でも件数付きで注意を促す。 */
export function centerSyncText(
  status: PriceCenterSyncStatus,
  lastErrorCode: string | null,
  mismatchCount: number,
  t?: PriceCenterTranslate,
): string {
  if (status === 'CONFIRMED') {
    return lastErrorCode === 'PRODUCT_PROJECTION_MISMATCH' && mismatchCount > 0
      ? translated(t, 'priceCenter.sync.centerNeedsReview', `官网同步完成（${mismatchCount}件要確認）`, { count: mismatchCount })
      : translated(t, 'priceCenter.sync.centerComplete', '官网同步完成');
  }
  if (status === 'RETRYING') return translated(t, 'priceCenter.sync.centerRetrying', '暂未确认，系统会自动重试');
  return translated(t, 'priceCenter.sync.centerSyncing', '已保存·同步中');
}

/** 轮询退避: 1.5s → 3s → 6s → 12s → 24s → 30s（上限）。 */
export function pollDelayMs(attempt: number): number {
  const base = 1_500 * 2 ** Math.max(0, Math.min(attempt, 5));
  return Math.min(base, 30_000);
}

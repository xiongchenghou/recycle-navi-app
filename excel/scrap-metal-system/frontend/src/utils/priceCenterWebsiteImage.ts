/**
 * 批4: 価格センターの実物写真アップロードの判断（JSX に入れない純関数）。
 *
 * compressImage() は data URL（data:image/jpeg;base64,xxx）を返すが、
 * 後端 PUT /price-center/products/{id}/image は {mime, imageBase64} を
 * 受ける。その橋渡しと、送達状態（push_state）の表示文言を持つ。
 */

export interface WebsiteImagePayload {
  mime: string;
  imageBase64: string;
}

const DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

/** data URL を後端の保存ボディへ。対応外の形式・壊れた文字列は null。 */
export function parseImageDataUrl(dataUrl: string): WebsiteImagePayload | null {
  const match = DATA_URL_PATTERN.exec(dataUrl);
  if (!match) return null;
  return { mime: match[1], imageBase64: match[2] };
}

/** 保存済み写真をプレビュー <img src> 用の data URL へ戻す */
export function websiteImageDataUrl(image: { mime: string; imageBase64: string }): string {
  return `data:${image.mime};base64,${image.imageBase64}`;
}

/**
 * 官网への送達状態の1行。PENDING は「異常ではなく待ち」——公開前の商品は
 * 官网にカードがまだ無いので、公開後の自動再送（5分毎）で届く。
 */
export function imagePushStateText(
  image: { pushState: string; lastPushError: string | null } | null,
  t?: PriceCenterTranslate,
): string {
  if (!image) return '';
  if (image.pushState === 'SENT') return t ? t('priceCenter.photo.pushSent') : '官网へ反映済み';
  if (image.pushState === 'FAILED') {
    const error = image.lastPushError ? `：${image.lastPushError}` : '';
    return t
      ? t('priceCenter.photo.pushFailed', { error })
      : `官网への送信に失敗（自動で再送します）${error}`;
  }
  if (image.lastPushError) {
    return t
      ? t('priceCenter.photo.pushPendingError', { error: image.lastPushError })
      : `官网へ送信待ち：${image.lastPushError}`;
  }
  return t ? t('priceCenter.photo.pushPending') : '官网へ送信待ち（数分内に自動送信）';
}

/** FAILED だけを注意色にする（PENDING は正常の待ち） */
export function isImagePushTrouble(
  image: { pushState: string } | null
): boolean {
  return image?.pushState === 'FAILED';
}
import type { TranslateParams, TranslationKey } from '../i18n';

type PriceCenterTranslate = (key: TranslationKey, params?: TranslateParams) => string;

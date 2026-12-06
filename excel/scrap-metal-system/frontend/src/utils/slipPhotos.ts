/**
 * 伝票そのものの写真（磅秤の読み・荷台・先方の秤量票 ＝ その取引の物証）の判断。
 *
 * 顧客写真（`customers.photo`）とは別物 —— あちらは「この人・この車」に付くので
 * 同じ客の伝票はどれも同じ写真を見る。こちらは**この 1 枚の伝票**に付く。
 *
 * JSX に判断を置かない（CLAUDE.md 並行窓口の作法 ⑦）。ここは全部 vitest で固定できる。
 */
import { compressImage } from './imageCompress';
import { parseImageDataUrl, type WebsiteImagePayload } from './priceCenterWebsiteImage';

/** 1 伝票あたりの上限。後端は UNIQUE(slip_id, position) + CHECK(1..4) で同じ値を守る */
export const MAX_SLIP_PHOTOS = 4;

/**
 * 原図の長辺。顧客写真の 800px より大きいのは、**磅秤の数字と秤量票の字を読む**ため
 * （削除済み `ShipmentPhotoUpload` が 1200px を選んでいたのと同じ理由）。
 * 1600px / q0.82 で実測 250〜450KB ＝ 後端の 1MB 上限に十分収まる。
 */
export const SLIP_PHOTO_MAX_SIZE = 1600;
export const SLIP_PHOTO_QUALITY = 0.82;

/**
 * サムネの長辺と品質。**一覧は 1 ページ最大 100 行**（`PAGE_SIZE_OPTIONS = [20,50,100]`）
 * なので、ここが緩いと一覧の転送量が MB 級になる。160px / q0.6 で実測 4〜8KB。
 * 表示は 40px 角なので、この品質で肉眼の差は出ない。
 */
export const SLIP_THUMB_MAX_SIZE = 160;
export const SLIP_THUMB_QUALITY = 0.6;

/** 後端 CHECK と同値。ここで先に弾くのは「送ってから 400」を避けるため */
export const SLIP_PHOTO_MAX_BYTES = 1_048_576;
export const SLIP_THUMB_MAX_BYTES = 24_576;

/** 圧縮前の原ファイルの上限。これを超える写真は読み込み自体が重い */
export const SLIP_PHOTO_SOURCE_MAX_BYTES = 20 * 1024 * 1024;

export interface SlipPhotoUploadBody {
  mime: string;
  imageBase64: string;
  thumbMime: string;
  thumbBase64: string;
}

/** base64 文字列が表す実バイト数（末尾の = を差し引く） */
export function base64ByteLength(base64: string): number {
  if (!base64) return 0;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * 1 枚の写真から「原図 + サムネ」を作って、後端がそのまま受け取れる形にする。
 *
 * <p>サムネを**前端で作る**のは、後端に画像処理の依存を入れないため
 * （`pom.xml` に該当ライブラリは 1 つも無い）。原図と一緒に 1 回で送る。</p>
 *
 * @throws Error 対応外の形式・大きすぎる場合。文言はそのまま toast に出せる日本語
 */
export async function buildSlipPhotoUpload(file: File): Promise<SlipPhotoUploadBody> {
  if (file.size > SLIP_PHOTO_SOURCE_MAX_BYTES) {
    throw new Error('写真が大きすぎます（20MB 以下を選んでください）');
  }
  const originalUrl = await compressImage(file, SLIP_PHOTO_MAX_SIZE, SLIP_PHOTO_QUALITY);
  const thumbUrl = await compressImage(file, SLIP_THUMB_MAX_SIZE, SLIP_THUMB_QUALITY);

  const original = requirePayload(originalUrl);
  const thumb = requirePayload(thumbUrl);

  if (base64ByteLength(original.imageBase64) > SLIP_PHOTO_MAX_BYTES) {
    throw new Error('写真を 1MB 以下に圧縮できませんでした。別の写真を選んでください');
  }
  if (base64ByteLength(thumb.imageBase64) > SLIP_THUMB_MAX_BYTES) {
    throw new Error('サムネイルを作れませんでした。別の写真を選んでください');
  }

  return {
    mime: original.mime,
    imageBase64: original.imageBase64,
    thumbMime: thumb.mime,
    thumbBase64: thumb.imageBase64,
  };
}

function requirePayload(dataUrl: string): WebsiteImagePayload {
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) throw new Error('写真を読み取れませんでした');
  return parsed;
}

/** 保存済みの写真を <img src> 用の data URL へ */
export function slipPhotoDataUrl(photo: { mime: string; imageBase64: string }): string {
  return `data:${photo.mime};base64,${photo.imageBase64}`;
}

/** サムネ行を <img src> 用の data URL へ（列は 40px 角で出す） */
export function slipThumbDataUrl(thumb: { thumbMime: string; thumbBase64: string }): string {
  return `data:${thumb.thumbMime};base64,${thumb.thumbBase64}`;
}

/** 「写真（2/4）」の見出し文言 */
export function slipPhotoCountLabel(count: number): string {
  return `写真（${count}/${MAX_SLIP_PHOTOS}）`;
}

/** これ以上足せるか（後端も UNIQUE で同じ上限を守っている） */
export function canAddMoreSlipPhotos(count: number): boolean {
  return count < MAX_SLIP_PHOTOS;
}

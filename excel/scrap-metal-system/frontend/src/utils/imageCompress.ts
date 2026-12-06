import { tNow } from './tNow';

/**
 * 画像を最大 maxSize x maxSize に縮小し、JPEG base64 文字列として返す
 */
export function compressImage(
  file: File,
  maxSize = 800,
  quality = 0.85
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxSize || height > maxSize) {
        const ratio = Math.min(maxSize / width, maxSize / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('Canvas 2D context not available')); return; }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(tNow('imageCompress.loadFailed')));
    };
    img.src = url;
  });
}

/**
 * photo フィールド（JSON配列 or 単一文字列 or null）を配列にパース
 */
export function parsePhotos(photo: string | null | undefined): string[] {
  if (!photo) return [];
  const trimmed = photo.trim();
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      return Array.isArray(arr) ? arr.filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [trimmed];
}

/**
 * 配列を JSON 文字列にシリアライズ（空なら null）
 */
export function serializePhotos(photos: string[]): string | null {
  if (photos.length === 0) return null;
  return JSON.stringify(photos);
}

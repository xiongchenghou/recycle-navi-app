import type { SaleOriginalUpload } from '../api/salesRecords';
import {
  ORIGINAL_MAX_BYTES, ORIGINAL_MAX_EDGE, ORIGINAL_THUMB_EDGE, ORIGINAL_THUMB_MAX_BYTES, fitWithin, intakePlan, jpegName, mimeOfFile,
} from './saleLedgerOriginals';

/**
 * 選んだファイルを、送る形（base64＋小さい絵）にする。ブラウザの canvas を使うのでここだけ別にしてある
 * （判断は `saleLedgerOriginals.ts`・jsdom の試験はこの部品を差し替える）。
 *
 * PDF と、上限以下の JPEG・PNG は<b>バイトを変えない</b>。縮めるのは大きい写真と、JPEG・PNG 以外の画像だけ。
 */
export type PrepareFailure = 'empty' | 'type' | 'tooBig' | 'unreadable';
export type Prepared = { ok: true; upload: SaleOriginalUpload } | { ok: false; why: PrepareFailure };

function readBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.onload = () => { const s = String(reader.result ?? ''); resolve(s.slice(s.indexOf(',') + 1)); };
    reader.readAsDataURL(blob);
  });
}

type Drawable = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** 画像を読む。向き（EXIF）は写真どおりに起こす。読めなければ null */
async function decode(blob: Blob): Promise<Drawable | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch { /* 下の <img> で試す（Safari の HEIC など） */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('decode failed')); img.src = url; });
    if (!(img.naturalWidth > 0)) return null;
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => { /* 持ち物なし */ } };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toJpeg(d: Drawable, edge: number, quality: number): Promise<Blob | null> {
  const { width, height } = fitWithin(d.width, d.height, edge);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return Promise.resolve(null);
  // 透ける PNG を JPEG にすると黒くなるので、白い紙の上に描く
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height);
  g.drawImage(d.source, 0, 0, width, height);
  return new Promise(resolve => canvas.toBlob(b => resolve(b), 'image/jpeg', quality));
}

/** 一覧に出す小さい絵。上限に収まらなければ付けない（一覧は印だけになる・原本は開けば見える） */
async function thumbOf(d: Drawable): Promise<{ thumbMime: string; thumbBase64: string } | null> {
  for (const [edge, q] of [[ORIGINAL_THUMB_EDGE, 0.6], [ORIGINAL_THUMB_EDGE, 0.45], [160, 0.5], [120, 0.4]] as const) {
    const blob = await toJpeg(d, edge, q);
    if (blob && blob.size > 0 && blob.size <= ORIGINAL_THUMB_MAX_BYTES) return { thumbMime: 'image/jpeg', thumbBase64: await readBase64(blob) };
  }
  return null;
}

export async function prepareOriginal(file: File): Promise<Prepared> {
  const plan = intakePlan(file);
  if (plan.how === 'reject') return { ok: false, why: plan.why };
  const name = (file.name || '').trim();
  try {
    if (plan.how === 'asIs' && plan.mime === 'application/pdf') {
      return { ok: true, upload: { fileName: name || 'original.pdf', mime: plan.mime, base64: await readBase64(file) } };
    }
    const d = await decode(file);
    if (!d) return { ok: false, why: mimeOfFile(file) === 'image/jpeg' || mimeOfFile(file) === 'image/png' ? 'unreadable' : 'type' };
    try {
      const thumb = await thumbOf(d);
      if (plan.how === 'asIs') {
        return { ok: true, upload: { fileName: name || (plan.mime === 'image/png' ? 'original.png' : 'original.jpg'), mime: plan.mime, base64: await readBase64(file), ...(thumb ?? {}) } };
      }
      for (const q of [0.85, 0.7, 0.5]) {
        const blob = await toJpeg(d, ORIGINAL_MAX_EDGE, q);
        if (blob && blob.size > 0 && blob.size <= ORIGINAL_MAX_BYTES) {
          return { ok: true, upload: { fileName: jpegName(name), mime: 'image/jpeg', base64: await readBase64(blob), ...(thumb ?? {}) } };
        }
      }
      return { ok: false, why: 'tooBig' };
    } finally {
      d.close();
    }
  } catch {
    return { ok: false, why: 'unreadable' };
  }
}

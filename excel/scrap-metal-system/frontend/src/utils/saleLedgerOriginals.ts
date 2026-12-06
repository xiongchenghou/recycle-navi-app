import type { SaleOriginal, SaleOriginalLink } from '../api/salesRecords';

/**
 * 売鉄記録の「仕切書の原本」（第 3 便 D）の判断。JSX と画像の加工（canvas）はここに置かない（並行窓口の作法 ⑦）。
 *
 * 紙（FAX）が正本で、ここに置くのはその写し。保存したら変えられず消せない（後端と DB が止める）。
 * できるのは取り下げ（理由つき・行は残る）と差し替え（新しい 1 枚を足して旧い 1 枚を取り下げる）だけ。
 */

/** 1 枚の上限。後端 `SaleStatementOriginalService.MAX_BYTES` と表の CHECK と同じ値 */
export const ORIGINAL_MAX_BYTES = 5_242_880;
/**
 * これより大きい画像だけ縮めて JPEG にする（紙を写した携帯の写真。毎晩の DB バックアップに乗るので欲張らない）。
 * これ以下の JPEG・PNG と、PDF は<b>1 バイトも変えずに</b>そのまま保存する（複合機の走査・電子で届いた仕切書）。
 */
export const ORIGINAL_KEEP_BYTES = 1_572_864;
export const ORIGINAL_MAX_EDGE = 2400;
export const ORIGINAL_THUMB_EDGE = 240;
/** 小さい絵の上限。後端 `MAX_THUMB_BYTES` と同じ値 */
export const ORIGINAL_THUMB_MAX_BYTES = 24_576;
/** 仕切 1 つに生きている原本の上限。後端 `MAX_ACTIVE` と同じ値 */
export const ORIGINAL_MAX_ACTIVE = 20;
export const ORIGINAL_REASON_MAX = 200;
/** ファイルを選ぶ窓に出す種類。写真（HEIC など）は読めれば JPEG にして取り込むので image/* も出す */
export const ORIGINAL_ACCEPT = 'image/*,application/pdf';

export type OriginalKind = 'image' | 'pdf';
export function originalKind(mime: string | null | undefined): OriginalKind | null {
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'image/jpeg' || mime === 'image/png') return 'image';
  return null;
}

/** 種類が空で届くファイル（ドラッグ・一部の携帯）は拡張子で見る */
export function mimeOfFile(file: { type?: string; name?: string }): string {
  const type = (file.type ?? '').toLowerCase();
  if (type) return type === 'image/jpg' ? 'image/jpeg' : type;
  const ext = (file.name ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'heic' || ext === 'heif' || ext === 'webp' || ext === 'bmp' || ext === 'gif' || ext === 'tif' || ext === 'tiff') return `image/${ext}`;
  return '';
}

/**
 * 取り込み方。asIs＝そのまま／reencode＝読んで JPEG にする（大きい写真・JPEG/PNG 以外の画像）／reject＝取り込めない。
 * PDF は加工しないので、上限を超えたら断る（縮めて読めなくなった証憑を残さない）。
 */
export type IntakePlan =
  | { how: 'asIs'; mime: 'image/jpeg' | 'image/png' | 'application/pdf' }
  | { how: 'reencode' }
  | { how: 'reject'; why: 'empty' | 'type' | 'tooBig' };

export function intakePlan(file: { type?: string; name?: string; size: number }): IntakePlan {
  if (!(file.size > 0)) return { how: 'reject', why: 'empty' };
  const mime = mimeOfFile(file);
  if (mime === 'application/pdf') return file.size > ORIGINAL_MAX_BYTES ? { how: 'reject', why: 'tooBig' } : { how: 'asIs', mime };
  if (mime === 'image/jpeg' || mime === 'image/png') return file.size > ORIGINAL_KEEP_BYTES ? { how: 'reencode' } : { how: 'asIs', mime };
  if (mime.startsWith('image/')) return { how: 'reencode' };
  return { how: 'reject', why: 'type' };
}

/** 長い辺を edge に収める（拡大はしない・0 にしない） */
export function fitWithin(width: number, height: number, edge: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (!(long > 0)) return { width: 1, height: 1 };
  const k = long > edge ? edge / long : 1;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** 加工した後の名前（中身が JPEG になったので拡張子も JPEG にする） */
export function jpegName(name: string | null | undefined): string {
  const base = (name ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  return `${base || 'original'}.jpg`;
}

/** base64 の字数から元のバイト数（末尾の = を引く） */
export function base64Bytes(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor(b64.length * 3 / 4) - pad;
}

/** 伝票ごとの生きている原本（結びから）。同じ結びが 2 度来ても 1 つ */
export function originalsBySlip(links: readonly SaleOriginalLink[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const l of links) {
    const list = out.get(l.slipId);
    if (!list) out.set(l.slipId, [l.originalId]);
    else if (!list.includes(l.originalId)) list.push(l.originalId);
  }
  return out;
}

/** 仕切（伝票の集まり）の生きている原本の枚数。1 枚が 2 つの伝票に結ばれていても 1 枚。結びが分からなければ null（0 と言わない） */
export function groupOriginalCount(slipIds: readonly number[], bySlip: ReadonlyMap<number, readonly number[]> | null | undefined): number | null {
  if (!bySlip) return null;
  const ids = new Set<number>();
  for (const s of slipIds) for (const id of bySlip.get(s) ?? []) ids.add(id);
  return ids.size;
}

/** その仕切の結びだけ新しいものへ差し替える（ほかの仕切の結びには触らない） */
export function replaceLinks(all: readonly SaleOriginalLink[] | null, slipIds: readonly number[], fresh: readonly SaleOriginalLink[]): SaleOriginalLink[] {
  const mine = new Set(slipIds);
  return [...(all ?? []).filter(l => !mine.has(l.slipId)), ...fresh.filter(l => mine.has(l.slipId))];
}

export const isRetired = (o: SaleOriginal) => o.retiredAt != null;

/** 並べる順: 生きている原本（取り込んだ順）→ 取り下げた原本（取り込んだ順・灰色） */
export function orderOriginals(list: readonly SaleOriginal[]): SaleOriginal[] {
  const byTime = (a: SaleOriginal, b: SaleOriginal) => (a.createdAt === b.createdAt ? a.id - b.id : a.createdAt < b.createdAt ? -1 : 1);
  return [...list.filter(o => !isRetired(o)).sort(byTime), ...list.filter(isRetired).sort(byTime)];
}

/** 取り下げた原本 → それを差し替えた新しい原本 */
export function replacementOf(list: readonly SaleOriginal[], retiredId: number): SaleOriginal | null {
  return list.find(o => o.replacesId === retiredId) ?? null;
}

/** 「312 KB」「1.2 MB」 */
export function fileSizeLabel(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 「2026/11/12 09:05」（JST の壁時計を後端がそのまま返す） */
export function originalWhen(at: string | null | undefined): string {
  if (!at) return '—';
  return `${at.slice(0, 10).replace(/-/g, '/')} ${at.slice(11, 16)}`;
}

/** 理由の検査。空と長すぎを断る（後端も断るが、送る前に言う） */
export function reasonProblem(reason: string): 'empty' | 'tooLong' | null {
  const r = reason.trim();
  if (r === '') return 'empty';
  return r.length > ORIGINAL_REASON_MAX ? 'tooLong' : null;
}

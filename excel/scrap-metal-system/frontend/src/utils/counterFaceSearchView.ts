import type { CounterFaceSearchCard } from '../api/counterFace';
import type { PlateHistoryCar } from '../types';
import { FACE_CAMERA_SETTINGS, type FaceCameraSetting } from './counterFaceScan';

/**
 * 「顔で探す」の候補カードの見せ方（名前・証件の一言・車牌の文字・似ている度合いの色）と、設定の開関を押せるかの判断。
 * 🔴 判断はここと utils/counterFaceLookup.ts だけ（JSX に書かない）。
 */

export function plateText(car: Pick<PlateHistoryCar, 'plateRegion' | 'plateClass' | 'plateKana'>): string {
  return [car.plateRegion, car.plateClass, car.plateKana].map(s => (s ?? '').trim()).filter(Boolean).join(' ');
}

/** YYYY-MM-DD → MM/DD（読めなければ空） */
export function shortDay(day: string | null | undefined): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(day ?? '');
  return m ? `${m[1]}/${m[2]}` : '';
}

/** 似ている度合いの色: 90 以上は緑、それ未満（85〜90）は琥珀 */
export function similarityTone(similarity: number | null | undefined): 'high' | 'mid' {
  return (similarity ?? 0) >= 90 ? 'high' : 'mid';
}

/** 証件の一言: 「運転免許証 ****1234」。種類が無ければ番号も出さない（何の番号か分からない数字を並べない） */
export function idLine(card: Pick<CounterFaceSearchCard, 'idType' | 'idLast4'>): string {
  const type = (card.idType ?? '').trim();
  if (!type) return '';
  return card.idLast4 ? `${type} ****${card.idLast4}` : type;
}

/** 大きく出す名前と、その下の小さい行（法人の担当者なら「会社名」・個人ならふりがな） */
export function cardNames(card: CounterFaceSearchCard): { main: string; kana: string; company: string | null } {
  if (card.contactId != null) {
    return { main: (card.contactName ?? '').trim() || (card.name ?? '').trim(), kana: (card.contactKana ?? '').trim(), company: (card.name ?? '').trim() || null };
  }
  return { main: (card.name ?? '').trim(), kana: (card.nameKana ?? '').trim(), company: null };
}

/**
 * 「顔で探す」の開関を押せるか: 閉じるのはいつでも。開けるのは告示（「証明書の写真も照合に使う」）の記録が在るときだけ（後端の 400 と同じ線）
 */
export function faceSearchSwitch(s: { searchEnabled: boolean; searchNoticePostedAt?: string | null }):
  { switchable: boolean; reason: 'needNotice' | null } {
  if (s.searchEnabled) return { switchable: true, reason: null };
  if (s.searchNoticePostedAt == null) return { switchable: false, reason: 'needNotice' };
  return { switchable: true, reason: null };
}

/** 「顔を枠に合わせる時間」に選べる秒数（後端は 10〜60 を受ける）と既定 */
export const FACE_LOOKUP_ALIGN_CHOICES = [10, 20, 30, 45, 60] as const;
export const FACE_LOOKUP_ALIGN_DEFAULT = 20;
/** 設定に入っている秒数を、選べる値のどれかへ寄せる（無い・範囲外は既定） */
/** 設定画面の「iPad のカメラ位置」でどれを押した状態に見せるか（知らない値・未取得は自動） */
export function faceCameraChoice(side: string | null | undefined): FaceCameraSetting {
  return (FACE_CAMERA_SETTINGS as readonly string[]).includes(side ?? '') ? (side as FaceCameraSetting) : 'AUTO';
}

export function faceLookupAlignChoice(seconds: number | null | undefined): number {
  if (seconds == null || !Number.isFinite(seconds)) return FACE_LOOKUP_ALIGN_DEFAULT;
  return [...FACE_LOOKUP_ALIGN_CHOICES].sort((a, b) => Math.abs(a - seconds) - Math.abs(b - seconds))[0];
}

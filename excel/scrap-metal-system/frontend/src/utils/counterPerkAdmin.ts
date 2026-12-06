import type { CounterPerk, PhotoAssist } from '../api/counterPerks';

/**
 * 管理頁「特典」の判断（大王 2026-10-25）。並べる・押させるのは `pages/CounterPerksPage.tsx`。
 *
 * <ul>
 *   <li>盆に出るのは「開いている品を並び順に上から trayMax 件」（後端 `CounterPerkService.tray` と同じ口径）</li>
 *   <li>並べ替えは落とした瞬間に保存（ADMIN）。開閉は全操作員</li>
 *   <li>写真 AI は修図の前後を並べて見せ、「この写真を使う」を押したときだけ差し替える。名前は空のときだけ埋める</li>
 * </ul>
 */

/** 特典の下限金額の入力（「100,000」「100000」「¥100,000」）を円へ。5,000〜1 億円の整数でなければ null（後端と同じ範囲） */
export function parseSpecialMinYen(input: string): number | null {
  const s = input.replace(/[\s,，¥￥円]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 5_000 && n <= 100_000_000 ? n : null;
}

/** 並び順（sortOrder → id）で並べる */
export function sortPerks(perks: readonly CounterPerk[]): CounterPerk[] {
  return [...perks].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

/** 盆に出る品の id（並び順・開いている品の先頭 trayMax 件） */
export function perksOnTray(perks: readonly CounterPerk[], trayMax: number): Set<number> {
  return new Set(sortPerks(perks).filter((p) => p.enabled).slice(0, Math.max(0, trayMax)).map((p) => p.id));
}

/** 開いているのに盆に入りきらない件数（「7 件目以降は出ません」の札） */
export function perksOverflow(perks: readonly CounterPerk[], trayMax: number): number {
  return Math.max(0, perks.filter((p) => p.enabled).length - Math.max(0, trayMax));
}

/** 落とした後の並び（id 列）。動かなければ null（保存しない） */
export function perkOrderAfterDrop(perks: readonly CounterPerk[], activeId: number, overId: number | null): number[] | null {
  if (overId == null || activeId === overId) return null;
  const ids = sortPerks(perks).map((p) => p.id);
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0) return null;
  ids.splice(to, 0, ...ids.splice(from, 1));
  return ids;
}

/** 並べ替えを手元で先に映す（保存の答えを待たない。失敗したら読み直す） */
export function applyPerkOrder(perks: readonly CounterPerk[], ids: readonly number[]): CounterPerk[] {
  const rank = new Map(ids.map((id, i) => [id, i + 1]));
  return perks.map((p) => (rank.has(p.id) ? { ...p, sortOrder: rank.get(p.id)! } : p));
}

/** 保存できるか（日本語名は必須・分類は必須） */
export function perkFormProblem(form: { nameJa: string; categoryId: number | null }): 'nameJa' | 'category' | null {
  if (!form.nameJa.trim()) return 'nameJa';
  if (form.categoryId == null) return 'category';
  return null;
}

/** 写真 AI の答え → 画面に出すもの。修図が無ければ「元の写真のまま」 */
export function photoAssistView(a: PhotoAssist | null | undefined): { enhanced: string | null; note: 'noKey' | 'failed' | null } {
  if (!a) return { enhanced: null, note: null };
  if (a.status === 'NO_KEY') return { enhanced: null, note: 'noKey' };
  if (a.status === 'FAILED' || !a.enhanced) return { enhanced: null, note: a.status === 'FAILED' ? 'failed' : null };
  return { enhanced: a.enhanced, note: null };
}

/** AI の名前の案は、名前欄が空のときだけ入れる（打った名前は上書きしない） */
export function nameAfterAssist(current: string, suggested: string | null | undefined): string {
  return current.trim() || !suggested?.trim() ? current : suggested.trim();
}

/** data URL → { base64, contentType }（後端へ送る形） */
export function splitDataUrl(dataUrl: string): { base64: string; contentType: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  return m ? { contentType: m[1], base64: m[2] } : null;
}

/** 上げる写真の大きさ（長い辺 1024px に縮める・拡大はしない） */
export function fitWithin(width: number, height: number, max = 1024): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max || long <= 0) return { width, height };
  const k = max / long;
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

/** 盆で待つ秒数の下拉に並べる値（後端の PICK_TIMEOUT_CHOICES と同じ・古い後端が返さないときの並び） */
export const PERK_PICK_TIMEOUT_CHOICES: readonly number[] = [10, 15, 20, 30, 45, 60];

/**
 * 盆で待つ秒数の下拉（V226・大王 2026-11-23「下拉选秒数」）。後端が返した並びを使い、読めなければ既定の並び。
 * 今の値が並びに無い（DB を直に書いた等）ときも、黙って別の値に見せないよう並びに差し込んで出す。
 */
export function perkPickTimeoutOptions(choices: readonly number[] | null | undefined, current: number): number[] {
  const list = choices && choices.length > 0 ? [...choices] : [...PERK_PICK_TIMEOUT_CHOICES];
  return list.includes(current) ? list : [current, ...list].sort((a, b) => a - b);
}

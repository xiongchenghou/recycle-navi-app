import type { CustomerContact } from '../types';
import { driverKey } from './corporateDriverPick';

/**
 * 法人のドライバーを「顔で選ぶ」窓の判断（大王 2026-11-24 問答卡「看脸选人（推荐）」「照稿全改」・D 草稿 4ZsfGx 系 v1）。
 * 画面（`DriverFaceWall` / `CorporateDriverPicker`）は並べるだけ。判断はここに置き vitest で守る。
 *
 * <ul>
 *   <li>並びは `candidateDriverOrder`（★前回この車の人が先頭・印だけ・自動では選ばない＝裁定 175）。ここは受け取った順を崩さない</li>
 *   <li>🔴 180 日以上来ていない人は畳んだ段「しばらく来ていない人」へ（大王 11-24 卡答「收到最下面」）。
 *       消さない・档案は変えない・<b>文字で絞ると畳まずに全員から探す</b>・★の人は畳まない</li>
 *   <li>番号 1〜9 は<b>いま見えている順</b>の先頭 9 人だけ（絞ると 1 から振り直す）</li>
 * </ul>
 */

/** 1 行に並べる枚数（上下の矢印はこの数だけ動く） */
export const DRIVER_WALL_COLS = 6;
/** これ以上来ていない人は畳む（日） */
export const DRIVER_ABSENT_DAYS = 180;
/** 数字キーで選べる人数 */
export const DRIVER_WALL_NUMBERED = 9;

const DAY = 86_400_000;

/** 最後に来た日。来場の記録が無い人は確認・登録の新しい方で代える（作ったばかりの人を畳まないため） */
function lastSeen(c: CustomerContact): number {
  const visit = c.manage?.lastVisitDate ? Date.parse(c.manage.lastVisitDate) : NaN;
  if (Number.isFinite(visit)) return visit;
  const times = [c.confirmedAt, c.updatedAt, c.createdAt].filter((v): v is string => !!v).map(v => Date.parse(v)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : NaN;
}

/** 畳む人か。日付が読めない人は畳まない（見えないより見える方が安全） */
export function isLongAbsent(c: CustomerContact, today: Date, lastContactId?: number | null): boolean {
  if (lastContactId != null && c.id === lastContactId) return false;
  const seen = lastSeen(c);
  return Number.isFinite(seen) && today.getTime() - seen >= DRIVER_ABSENT_DAYS * DAY;
}

export interface DriverWall {
  /** 上の格子（いつも見える） */
  recent: CustomerContact[];
  /** 畳んだ段の人（絞っているときは空） */
  absent: CustomerContact[];
  /** いま画面に出ている順（矢印・Enter・数字はこの並びで数える） */
  visible: CustomerContact[];
  /** 絞った結果 0 人（名簿は居る） */
  noMatch: boolean;
}

/**
 * 格子の中身。{@code ordered} は表示順に並べ済みの名簿（しまった人・他社の人は除いた物）。
 * 文字が在れば氏名・ふりがなで絞り、畳まない。文字が無ければ 180 日以上の人を畳み、{@code showAbsent} のときだけ下に続ける。
 */
export function driverWall(ordered: CustomerContact[], query: string, today: Date,
  options: { showAbsent?: boolean; lastContactId?: number | null } = {}): DriverWall {
  const q = driverKey(query);
  if (q) {
    const hit = ordered.filter(c => driverKey(c.name).includes(q) || driverKey(c.furigana).includes(q));
    return { recent: hit, absent: [], visible: hit, noMatch: ordered.length > 0 && hit.length === 0 };
  }
  const recent = ordered.filter(c => !isLongAbsent(c, today, options.lastContactId));
  const absent = ordered.filter(c => isLongAbsent(c, today, options.lastContactId));
  return { recent, absent, visible: options.showAbsent ? [...recent, ...absent] : recent, noMatch: false };
}

/** 札の番号（1〜9）。見えている順の先頭 9 人だけ。それ以外は null */
export function wallNumber(visible: CustomerContact[], id: number): number | null {
  const i = visible.findIndex(c => c.id === id);
  return i >= 0 && i < DRIVER_WALL_NUMBERED ? i + 1 : null;
}

export type WallKey = { kind: 'pick'; index: number } | { kind: 'move'; to: number } | null;

/**
 * 窓の中のキー。数字 1〜9＝その番号の人／矢印＝札を動かす（上下は 1 行＝{@link DRIVER_WALL_COLS} 枚）／Enter＝いまの札。
 * まだ札を選んでいない（{@code current} が -1）とき: 矢印は 1 枚目へ、Enter は 1 人しか見えていなければその人。
 * 🔴 日本語入力の変換中（isComposing / 229）は何もしない。Ctrl・Alt・⌘ 付きは窓の外（快捷键・ブラウザ）へ譲る。
 * Escape は窓の殻（Modal）が閉じるのでここでは扱わない。
 * 🔴 キーを取るのは<b>検索欄と顔の札の上だけ</b>（{@code from}）。それ以外の釦（新規・名簿を管理・畳んだ段・やり直す・この人にする）に
 * 焦点があるときの Enter はその釦のもの —— 取ると「名簿を管理」で Enter を押した人が、乗せていた司機に決まって窓が閉じる（Codex #1866）。
 * 🔴 札の上の Enter・空白は<b>いま光っている札（右の欄に出ている人）</b>に決める。釦そのものに任せると、焦点の札と
 * 光っている札（矢印・鼠標で動かした先）が食い違ったとき、画面に出ていない人に決まる（A2 #1866 RETURN）。
 * 矢印で動かしたときは呼ぶ側が焦点も動かす（光と焦点を揃える）。
 */
export type WallKeyFrom = 'search' | 'card' | 'other';
export function wallKey(e: { key: string; from: WallKeyFrom; isComposing?: boolean; keyCode?: number; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean },
  current: number, count: number, cols = DRIVER_WALL_COLS): WallKey {
  if (e.from === 'other') return null;
  if (e.from === 'card' && e.key === ' ') e = { ...e, key: 'Enter' };
  if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.altKey || e.metaKey || count === 0) return null;
  if (/^[1-9]$/.test(e.key)) {
    const n = Number(e.key);
    return n <= Math.min(count, DRIVER_WALL_NUMBERED) ? { kind: 'pick', index: n - 1 } : null;
  }
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : e.key === 'ArrowUp' ? -cols : 0;
  if (step) {
    if (current < 0 || current >= count) return { kind: 'move', to: 0 };
    const to = current + step;
    // 端で止まる（回り込むと「どこへ行ったか」を見失う）。下の行が短いときは最後の札へ
    const lastRow = Math.floor((count - 1) / cols);
    return { kind: 'move', to: to < 0 ? current : to <= count - 1 ? to : step === cols && Math.floor(current / cols) < lastRow ? count - 1 : current };
  }
  if (e.key === 'Enter') {
    if (current >= 0 && current < count) return { kind: 'pick', index: current };
    return count === 1 ? { kind: 'pick', index: 0 } : null;
  }
  return null;
}

/** 顔の切り出し（画像の幅に対する割合）。`whole`＝切らずに全体を出す（右上に「全体」） */
export type FaceCrop = { kind: 'face'; x: number; y: number; w: number; h: number } | { kind: 'whole' };

/**
 * 証件の小図から顔の所だけを正方形で切る（AI は使わない・費用ゼロ）。
 * 運転免許証・マイナンバーカード・在留カードは<b>横長のカード（86×54＝1.59）で顔写真が右</b>なので、その比の画像だけ右側を切る。
 * パスポート（顔が左）・縦の写真・比が合わない写し（余白付きの撮影など）は切り損ねるので全体を出す。
 * ⚠️ 2026-10-13「证件只显示一半」は<b>証件の小図を正方形に切って左半分が消えた</b>話。ここは顔を選ぶための札で、
 * 証件そのものは右の欄・拡大で全体を出す（全体を見る所は残す）。
 */
export function faceCrop(width: number, height: number): FaceCrop {
  if (!(width > 0 && height > 0)) return { kind: 'whole' };
  const ratio = width / height;
  if (ratio < 1.5 || ratio > 1.7) return { kind: 'whole' };
  const h = 0.64;
  const w = h / ratio;
  const center = 0.835;
  const x = Math.min(1 - w, Math.max(0, center - w / 2));
  return { kind: 'face', x, y: 0.16, w, h };
}

/** 切り出しを枠いっぱいに出す img の style（枠は正方形・overflow:hidden） */
export function faceCropStyle(crop: FaceCrop): { width: string; height: string; left: string; top: string } | null {
  if (crop.kind !== 'face') return null;
  const pct = (v: number) => `${Math.round(v * 10000) / 100}%`;
  return { width: pct(1 / crop.w), height: pct(1 / crop.h), left: pct(-crop.x / crop.w), top: pct(-crop.y / crop.h) };
}

/** 写しの無い人の札に出す 1 字（姓の頭） */
export function initialOf(name: string): string {
  return Array.from(name.trim())[0] ?? '？';
}

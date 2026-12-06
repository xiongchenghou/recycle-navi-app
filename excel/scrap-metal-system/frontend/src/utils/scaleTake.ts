import type { ScaleBoth, ScaleOne, ScaleSource, ScaleTakeCode } from '../api/scale';
import type { TranslationKey } from '../i18n/types';
import type { ScaleMarks } from '../types';

/**
 * 秤の自動読取の画面側の判断（2.5 方案 v1・D 草稿 v9・大王 10-24 問答卡）。判断はここだけ —— SlipForm・外場はこれを呼ぶだけ。
 *
 * <ul>
 *   <li>🔴 開関が両方 OFF なら何も描かない・キーも奪わない（今の画面と 1 像素も変えない）</li>
 *   <li>PC: 総重量で F9 ＝小秤・Shift+F9 ＝大秤。皮重は大秤だけ（小秤で皮を量る運用は無い）。入れた後は Enter と同じ行き先</li>
 *   <li>IME で変換中の F9 は変換の操作なので奪わない（Windows の日本語 IME は F9 が全角英数）</li>
 *   <li>不安定・切断・単位未決定は「手で入力」—— 止めない。手で打つ口はいつも開いている</li>
 * </ul>
 */

export type ScaleField = 'gross' | 'tare';

/** 開関がどちらか ON か（OFF なら画面は何もしない） */
export function scaleLiveOn(both: ScaleBoth | null | undefined): boolean {
  return !!both && (both.small?.enabled === true || both.truck?.enabled === true);
}

/** 押されたキーが秤の取り入れか。F9＝小秤・Shift+F9＝大秤。変換中・修飾キー付きは null */
export function scaleKeySource(k: {
  key: string; shiftKey: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean;
  isComposing?: boolean; keyCode?: number;
}): ScaleSource | null {
  if (k.isComposing || k.keyCode === 229) return null;
  if (k.key !== 'F9' || k.ctrlKey || k.altKey || k.metaKey) return null;
  return k.shiftKey ? 'truck' : 'small';
}

/** 明細の列（entryEnterRoute の番号）→ 秤から入れられる欄。総重量(1)・皮重(2) だけ */
export function scaleFieldOfCol(col: number): ScaleField | null {
  return col === 1 ? 'gross' : col === 2 ? 'tare' : null;
}

/** 焦点の要素 → 明細表の中の欄（列を問わない）。重量の欄かどうかは {@link scaleFieldOfCol} で見る。表の外・入力欄でないなら null */
export function scaleFocusOf(el: Element | null, table: Element | null): { row: number; col: number; input: HTMLInputElement } | null {
  if (!(el instanceof HTMLInputElement) || !table?.contains(el) || el.dataset.col == null) return null;
  return { row: Number(el.dataset.row), col: Number(el.dataset.col), input: el };
}

/** この欄にこの秤から入れてよいか。小秤は総重量だけ、大秤は総重量と皮重 */
export function scaleCanFill(source: ScaleSource, field: ScaleField): boolean {
  return field === 'gross' || source === 'truck';
}

/** この欄に並べる秤（開関 ON の秤だけ・小秤が先）。空なら何も描かない */
export function scaleSourcesFor(field: ScaleField | null, both: ScaleBoth | null | undefined): ScaleSource[] {
  if (!field || !both) return [];
  return (['small', 'truck'] as const).filter((s) => both[s]?.enabled && scaleCanFill(s, field));
}

/** {@code step} の倍数へ切り下げる（後端 ScaleTakeRules.floorToStep と同じ・小数 1 桁）。浮動小数の誤差で 1 単位落とさない */
export function floorToStep(value: number, step: number): number {
  const units = Math.floor(value / step + 1e-9);
  return Math.round(units * step * 10) / 10;
}

/** 見せる数（kg）。3 桁区切り・小数は要るときだけ 1 桁（「12,340」「128.5」） */
export function formatScaleKg(value: number): string {
  return value.toLocaleString('ja-JP', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

export type ScaleReadingView =
  | { kind: 'hidden' }
  | { kind: 'ready'; value: number; text: string; seq: number }
  | { kind: 'taken'; value: number; text: string }
  | { kind: 'manual'; why: 'offline' | 'unstable' | 'stepUnset' | 'negative' };

/**
 * 秤 1 台の姿 → 画面の札。値は入る数（切り下げ後）で見せる。
 * 取り入れ済み（同じ読数）は値を薄く見せて押させない —— 次の荷が載れば読数が変わって戻る。
 */
export function scaleReadingView(one: ScaleOne | null | undefined): ScaleReadingView {
  if (!one?.enabled) return { kind: 'hidden' };
  if (!one.connected || one.value == null || one.seq == null) return { kind: 'manual', why: 'offline' };
  if (one.step == null || !(one.step > 0)) return { kind: 'manual', why: 'stepUnset' };
  if (one.value < 0) return { kind: 'manual', why: 'negative' };
  if (!one.stable) return { kind: 'manual', why: 'unstable' };
  const value = floorToStep(one.value, one.step);
  const text = formatScaleKg(value);
  return one.taken ? { kind: 'taken', value, text } : { kind: 'ready', value, text, seq: one.seq };
}

/** 取り入れが断られた理由 → 画面の一言の鍵（i18n）。OK は null */
export function scaleTakeErrorKey(code: ScaleTakeCode | string): TranslationKey | null {
  switch (code) {
    case 'OK': return null;
    case 'MOVED':
    case 'UNSTABLE': return 'scale.err.unstable';
    case 'TAKEN': return 'scale.err.taken';
    case 'STALE':
    case 'OFFLINE':
    case 'NO_READING': return 'scale.err.offline';
    case 'STEP_UNSET': return 'scale.err.stepUnset';
    case 'NEGATIVE': return 'scale.err.negative';
    case 'DISABLED': return 'scale.err.disabled';
    default: return 'scale.err.failed';
  }
}

/**
 * 直前・揺れの値（大秤データ活用 第 1・2 条）を断られた理由の一言。普通の取り入れと同じ号でも意味が違う:
 * 直前の MOVED/STALE＝次の車が乗った・60 秒過ぎた（もう取れない）／揺れの MOVED/UNSTABLE＝揺れの値が変わった・安定した（もう一度押す）
 */
export function scaleRecentErrorKey(mode: 'JUST_LEFT' | 'UNSTABLE', code: ScaleTakeCode | string): TranslationKey | null {
  if (mode === 'JUST_LEFT' && (code === 'MOVED' || code === 'STALE')) return 'scale.err.recentGone';
  if (mode === 'UNSTABLE' && (code === 'MOVED' || code === 'UNSTABLE')) return 'scale.err.swingChanged';
  return scaleTakeErrorKey(code);
}

/** 取り入れた数を欄へ入れる文字列（明細の重量は小数 1 桁まで・「128」「128.5」） */
export function scaleValueText(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/**
 * 外場の「↓」釦（幅 96px 固定）の数字の字の大きさ。7 字まで 20px、8 字から 18px、
 * それでも入らなければ幅に合わせて縮める —— 省略記号（…）で桁を消さない（大王 10-24「不截断」）。
 */
export const FIELD_TAKE_SLOT_PX = 96;
export function fieldTakeFontPx(text: string, slotPx = FIELD_TAKE_SLOT_PX): number {
  const base = text.length <= 7 ? 20 : 18;
  // 数字・区切りの平均の字幅 ≈ 0.62em（等幅の数字）。左右の余白 8px
  const fit = Math.floor((slotPx - 8) / (text.length * 0.62));
  return Math.max(10, Math.min(base, fit));
}

/**
 * 外場の重量鍵盤に並べる「↓」の数。鍵盤を開いた時に決めて開いている間は変えない（押す場所が動かない・裁定 111）。
 * 総重量＝ON の秤の数、皮重＝大秤だけ、ダスト・重量引＝なし。
 */
export function fieldTakeSlots(field: 'gross' | 'tare' | 'dustRate' | 'deduction', both: ScaleBoth | null | undefined): ScaleSource[] {
  if (field !== 'gross' && field !== 'tare') return [];
  return scaleSourcesFor(field, both);
}

/**
 * この伝票で秤から取り入れたか —— 保存の後に読数を伝票へ結べなかったとき、知らせるかどうかの判断（監査 11-13 08-swallow P3）。
 * 秤を使っていない伝票は結ぶ物が無いので、結ぶ通信が落ちても知らせない（雑音にしない）。
 * 手で直した格（scaleWas に数がある）も、取り入れの記録は残っているので数える。「上の皮重と同じ」の複写は元の行が数える。
 */
export function slipTookFromScale(
  items: readonly { scaleMarks?: ScaleMarks; scaleWas?: { gross?: number | 'copy'; tare?: number | 'copy' } }[],
): boolean {
  return items.some(item =>
    item.scaleMarks?.gross?.kind === 'scale' || item.scaleMarks?.tare?.kind === 'scale'
    || typeof item.scaleWas?.gross === 'number' || typeof item.scaleWas?.tare === 'number');
}

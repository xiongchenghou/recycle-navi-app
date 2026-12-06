/**
 * 車牌詳細の窓の判断（裁定 297・大王 2026-11-19「B 一键整套」・草稿 plate-detail-evolution）。
 * JSX に条件を埋めない（並行窓口の作法 6）ので、ここへ寄せて試験で守る。
 */
import type { PlateCombo } from '../api/customers';
import { PLATE_REGIONS, filterPlateClass, validatePlateClass, validatePlateKana } from './plateValidation';

export type PlateField = 'region' | 'plateClass' | 'kana';
export type PlateFieldStatus = 'done' | 'current' | 'empty';

export interface PlateValues { region: string; plateClass: string; kana: string }

/** 次に埋める欄: 焦点のある欄が空ならそこ、そうでなければ 地域→分類→かな の最初の空き。全部埋まっていれば null */
export function currentPlateField(values: PlateValues, focused: PlateField | null): PlateField | null {
  if (focused && !values[focused]) return focused;
  if (!values.region) return 'region';
  if (!values.plateClass) return 'plateClass';
  if (!values.kana) return 'kana';
  return null;
}

/** 各欄の右上の札: ✓（値あり）／入力中（次に埋める欄）／未入力 */
export function plateFieldStatus(field: PlateField, values: PlateValues, focused: PlateField | null): PlateFieldStatus {
  if (values[field]) return 'done';
  return currentPlateField(values, focused) === field ? 'current' : 'empty';
}

/** 実物の車牌の下段の番号: 4 桁は「12-34」、3 桁以下は頭を「・」で埋める（「・123」「・・12」） */
export function formatPlateNumber(plateNo: string | undefined): string {
  const digits = String(plateNo ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 4);
  if (!digits) return '';
  if (digits.length === 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return '・'.repeat(4 - digits.length) + digits;
}

export interface CameraCombo { region: string; plateClass: string; kana: string; seenAt?: string | null }

export type HistoryItem =
  | { kind: 'camera'; region: string; plateClass: string; kana: string; seenAt?: string | null }
  | { kind: 'record'; region: string; plateClass: string; kana: string; uses: number; lastUsed?: string | null };

const KNOWN_REGIONS = new Set(PLATE_REGIONS.flatMap(group => group.regions));

/**
 * 3 つとも今の検査を通る組だけ「以前の登録」に出す。昔の記録には今は断る値（外れたかな「へ」など）が残っていて、
 * 押すと地域・分類だけ入りかなは元のまま＝混ざった組を保存してしまう（#1763 Codex 指摘）。通らない組は札ごと出さない。
 */
export function isApplicableCombo(c: { region: string; plateClass: string; kana: string }): boolean {
  return KNOWN_REGIONS.has(c.region)
    && filterPlateClass(c.plateClass) === c.plateClass && !validatePlateClass(c.plateClass)
    && !validatePlateKana(c.kana);
}

/** 一行に並べる数（50px の固定行・1080 幅で実測 3 個まで切れずに入る。見えない札を Tab で踏ませないよう、超えた分は作らない） */
export const HISTORY_LIMIT = 3;

/**
 * 「以前の登録」の並び: カメラが読んだ 3 つが揃っていれば先頭（同じ組の記録は重ねない）、続いて記録の多い順。
 * 並べるだけ——押されるまで欄は書かない（裁定 238・256 と同じ「預填は書き込みではない」）。
 */
export function historyItems(combos: PlateCombo[], camera: CameraCombo | null | undefined): HistoryItem[] {
  const out: HistoryItem[] = [];
  const key = (c: { region: string; plateClass: string; kana: string }) => `${c.region}|${c.plateClass}|${c.kana}`;
  const seen = new Set<string>();
  if (camera && camera.region && camera.plateClass && camera.kana && isApplicableCombo(camera)) {
    out.push({ kind: 'camera', region: camera.region, plateClass: camera.plateClass, kana: camera.kana, seenAt: camera.seenAt });
    seen.add(key(camera));
  }
  for (const c of combos) {
    if (out.length >= HISTORY_LIMIT) break;
    if (!c.region || !c.plateClass || !c.kana || !isApplicableCombo(c) || seen.has(key(c))) continue;
    seen.add(key(c));
    out.push({ kind: 'record', region: c.region, plateClass: c.plateClass, kana: c.kana, uses: c.uses, lastUsed: c.lastUsed });
  }
  return out;
}

export function sameCombo(a: PlateValues, b: { region: string; plateClass: string; kana: string }): boolean {
  return a.region === b.region && a.plateClass === b.plateClass && a.kana === b.kana;
}

/** 「2026-11-02」→ 今年なら「11/02」、それ以外は「2025/08」。読めなければ空 */
export function shortComboDate(date: string | null | undefined, today: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ''));
  if (!m) return '';
  return Number(m[1]) === today.getFullYear() ? `${m[2]}/${m[3]}` : `${m[1]}/${m[2]}`;
}

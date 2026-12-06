import type { ScaleHistoryCam, ScaleHistoryTakePlate, ScaleHistoryUsualTare } from '../api/scaleHistory';
import type { TranslationKey } from '../i18n';
import type { ScaleField } from './scaleTake';
import { scaleMarkValid, type TruckRow } from './scaleTruckEntry';
import { camDigits, camLabel, camSwapped, type CamLabel } from './scaleCamPlate';

/**
 * 開単頁の「この伝票の計量」に出す「称った時に秤の上に居た車」（大王 2026-11-24 問答卡「三处一起做」・草稿 78dawSjLxcew6WnnajdEfM）。
 * 判定は全部ここ（JSX に条件を埋めない）。ナンバーは大秤の記録（V231）から引くだけで、伝票の車番・重さは何も変えない。
 *
 * - 総重量は大秤から入った最初の行、皮重は最後の行の取り入れ（scale_takes.id）を見る。手で直した格・複写・小秤は見ない
 * - 取り入れはあるがまだ答えが無い →「—」（席は空けたまま・裁定 111）
 * - 総重量と皮重でカメラが別の車を見た（両方 SOLID で番号が違う）→ 皮重の席を黄色（止めない・記録だけ）
 */

export interface SlipTakeIds { gross: number | null; tare: number | null }

const takeIdOf = (row: TruckRow, field: ScaleField): number | null => {
  if (!scaleMarkValid(row, field)) return null;
  const m = row.scaleMarks?.[field];
  if (!m || m.kind !== 'scale' || m.source !== 'truck') return null;
  return m.takeId != null && Number.isSafeInteger(m.takeId) && m.takeId > 0 ? m.takeId : null;
};

export function slipTakeIds(rows: readonly TruckRow[]): SlipTakeIds {
  let gross: number | null = null;
  let tare: number | null = null;
  for (const r of rows) {
    const g = takeIdOf(r, 'gross');
    if (gross == null && g != null) gross = g;
    const w = takeIdOf(r, 'tare');
    if (w != null) tare = w;
  }
  return { gross, tare };
}

/** 問い合わせる取り入れ（重複なし・昇順＝同じ組なら同じ鍵） */
export function takeIdsKey(ids: SlipTakeIds): string {
  return [...new Set([ids.gross, ids.tare].filter((x): x is number => x != null))].sort((a, b) => a - b).join(',');
}

export function takePlateCam(p: ScaleHistoryTakePlate | null | undefined): ScaleHistoryCam | null {
  if (!p?.state) return null;
  return { state: p.state, plateNo: p.plateNo, region: p.region, classNo: p.classNo, kana: p.kana, full: p.full };
}

/** まだ聞き直す値打ちのある答え（行が無い・待読）。他は確定で、もう聞かない */
export function takePlatePending(p: ScaleHistoryTakePlate | null | undefined): boolean {
  return !p || !p.state || p.state === 'UNREAD';
}

export interface SlipCamCell {
  /** 取り入れが無い格は null（何も出さない）。取り入れはあるが答えが無い格は label が null（「—」） */
  label: CamLabel | null;
}
export interface SlipCamView {
  gross: SlipCamCell | null;
  tare: SlipCamCell | null;
  /** 総重量と皮重で別の車 */
  swapped: { gross: string; tare: string } | null;
}

export function slipCamView(ids: SlipTakeIds, plates: readonly ScaleHistoryTakePlate[] | null | undefined): SlipCamView | null {
  if (ids.gross == null && ids.tare == null) return null;
  const byId = new Map((plates ?? []).map((p) => [p.takeId, p]));
  const g = ids.gross != null ? takePlateCam(byId.get(ids.gross)) : null;
  const w = ids.tare != null ? takePlateCam(byId.get(ids.tare)) : null;
  // 同じ取り入れを両方に使った（1 行だけの伝票で総重量の格に皮重が無い等）は比べない
  const swapped = ids.gross != null && ids.tare != null && ids.gross !== ids.tare && camSwapped(g, w)
    ? { gross: camDigits(g?.plateNo), tare: camDigits(w?.plateNo) } : null;
  return {
    gross: ids.gross != null ? { label: camLabel(g) } : null,
    tare: ids.tare != null ? { label: camLabel(w) } : null,
    swapped,
  };
}

/** 表の 1 格の字と色（「—」も含めてここで決める） */
export interface SlipCamText { key: TranslationKey | null; params?: Record<string, string>; text?: string; tone: 'solid' | 'weak' | 'muted' | 'warn' }
export function slipCamText(cell: SlipCamCell | null, swapped: SlipCamView['swapped'], field: 'gross' | 'tare', compact = false): SlipCamText | null {
  if (!cell) return null;
  // compact＝右の柱の表（幅 296px）: 格には番号だけを黄色で、「別の車」の一文は表の下の行に差し替えて出す
  if (field === 'tare' && swapped) return { key: compact ? 'scaleHistory.cam.plate' : 'slip.rail.weigh.camSwapped', params: { p: swapped.tare }, tone: 'warn' };
  if (!cell.label) return { key: null, text: '—', tone: 'muted' };
  return { key: cell.label.key, params: cell.label.params, tone: cell.label.tone };
}

const fmtKg = (n: number) => Math.round(n).toLocaleString('ja-JP');

/**
 * 皮重を量る時の一言「ふだんの空車 3,170〜3,210 kg」（大王 11-24「只提示不填」・3 趟以上の車だけ）。
 * 皮重の格へ入る時だけ。車番が 0・空・答えが無い →null（何も足さない）
 */
export function usualTareHint(field: ScaleField | null | undefined, plate: string | null | undefined, u: ScaleHistoryUsualTare | null | undefined):
  { key: TranslationKey; params: Record<string, string> } | null {
  if (field !== 'tare' || !u || u.samples < 3) return null;
  if (!camDigits(plate) || camDigits(plate) === '0' || camDigits(plate) !== camDigits(u.plate)) return null;
  const min = Number(u.min); const max = Number(u.max);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0) return null;
  return Math.round(min) === Math.round(max)
    ? { key: 'scale.band.usualTareOne', params: { kg: fmtKg(min) } }
    : { key: 'scale.band.usualTare', params: { min: fmtKg(min), max: fmtKg(max) } };
}

/** ふだんの空車を聞く車番。後端は伝票の車番と<b>そのままの字</b>で突き合わせるので、前後の空白だけ落として送る（0・空は聞かない） */
export function usualTarePlate(plate: string | null | undefined): string | null {
  const p = (plate ?? '').trim();
  const d = camDigits(p);
  return p && d && d !== '0' && p.length <= 4 ? p : null;
}

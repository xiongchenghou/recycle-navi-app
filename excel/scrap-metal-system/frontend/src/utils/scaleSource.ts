import type { TranslateParams, TranslationKey } from '../i18n';
import type { CreateSlipItemRequest, ScaleFieldMark, ScaleSourceKind, ScaleTakeModeKind, SlipFormItem, SlipItem } from '../types';
import type { ScaleField } from './scaleTake';
import { scaleMarkValid } from './scaleTruckEntry';

/**
 * 格の大秤の出所を伝票と一緒に残す（大秤データ活用 第 3 条・裁定 251〔仮番〕・V202）。
 * 画面の印（scaleMarks）と手直し前の読み値（scaleWas・第 4 条）⇄ 明細の出所の列、の変換だけを置く純関数。
 *
 * <ul>
 *   <li>保存: 本当の印 → TRUCK（値・takeId）／COPY（複写した数）。手で直した格 → TRUCK（直す前の値）／COPY（値なし）</li>
 *   <li>開き直し: 格の数が保存した値と同じ → 同じ印に戻す。違う → scaleWas（「秤 → 手」）。旧い伝票（列が空）→ 何もしない</li>
 *   <li>🔴 紙・PDF・客の iPad はこの列を読まない</li>
 * </ul>
 */

/** 開き直した印の seq。今の読数の番号（正）・履歴の取り入れ（-reading.id）と決して重ならない */
export const RESTORED_SCALE_SEQ = Number.MIN_SAFE_INTEGER;

type SourceCols = Pick<CreateSlipItemRequest,
  'grossScaleSource' | 'grossScaleValue' | 'grossScaleTakeId' | 'tareScaleSource' | 'tareScaleValue' | 'tareScaleTakeId'>;
type FieldSource = { source: ScaleSourceKind; value: number | null; takeId: number | null } | null;
type SourceRow = Pick<SlipFormItem, 'grossWeight' | 'emptyWeight' | 'scaleMarks' | 'scaleWas'>;
/** 保存済みの明細の取り入れ方（読むだけ・V209） */
type ModeCols = Partial<Pick<SlipItem, 'grossScaleTakeMode' | 'tareScaleTakeMode'>>;
const modeOf = (m: unknown): ScaleTakeModeKind | undefined => (m === 'JUST_LEFT' || m === 'UNSTABLE' ? m : undefined);

const prefix = (field: ScaleField) => (field === 'gross' ? 'gross' : 'tare');
const finitePositive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

function fieldSourceForSave(row: SourceRow, field: ScaleField): FieldSource {
  const mark = row.scaleMarks?.[field];
  if (mark && scaleMarkValid(row, field)) {
    if (mark.kind === 'copy') return finitePositive(mark.value) ? { source: 'COPY', value: mark.value, takeId: null } : null;
    if (mark.source !== 'truck' || !finitePositive(mark.value)) return null;
    return { source: 'TRUCK', value: mark.value, takeId: finitePositive(mark.takeId) ? mark.takeId : null };
  }
  const was = row.scaleWas?.[field];
  if (was === 'copy') return { source: 'COPY', value: null, takeId: null };
  if (finitePositive(was)) return { source: 'TRUCK', value: was, takeId: null };
  return null;
}

/** 保存の明細へ足す出所の列。出所の無い格は null を明示（更新で旧い出所を残さない） */
export function scaleSourceForSave(row: SourceRow): SourceCols {
  const out: SourceCols = {};
  for (const field of ['gross', 'tare'] as const) {
    const s = fieldSourceForSave(row, field);
    const p = prefix(field);
    out[`${p}ScaleSource`] = s?.source ?? null;
    out[`${p}ScaleValue`] = s?.value ?? null;
    out[`${p}ScaleTakeId`] = s?.takeId ?? null;
  }
  return out;
}

/** 開き直した明細の印と scaleWas。出所の無い格は何も足さない（旧い伝票は今までと同じ） */
export function scaleMarksFromSaved(item: Pick<SlipItem, keyof SourceCols> & ModeCols, row: Pick<SlipFormItem, 'grossWeight' | 'emptyWeight'>):
  Pick<SlipFormItem, 'scaleMarks' | 'scaleWas'> {
  const marks: NonNullable<SlipFormItem['scaleMarks']> = {};
  const was: NonNullable<SlipFormItem['scaleWas']> = {};
  for (const field of ['gross', 'tare'] as const) {
    const p = prefix(field);
    const source = item[`${p}ScaleSource`];
    if (source !== 'TRUCK' && source !== 'COPY') continue;
    const value = item[`${p}ScaleValue`];
    const takeId = item[`${p}ScaleTakeId`];
    const text = String((field === 'gross' ? row.grossWeight : row.emptyWeight) ?? '').trim();
    const same = finitePositive(value) && text !== '' && Number(text) === value;
    if (source === 'TRUCK') {
      if (!finitePositive(value)) continue;
      if (same) {
        const mode = modeOf(item[`${p}ScaleTakeMode`]);
        // 札「秤・直前／秤・ゆれ中」を開き直しても出す（C2b）。安定は今までどおり mode を持たない
        const mark: ScaleFieldMark = { kind: 'scale', source: 'truck', seq: RESTORED_SCALE_SEQ, value, ...(mode ? { mode } : {}) };
        marks[field] = finitePositive(takeId) ? { ...mark, takeId } : mark;
      } else if (text !== '') {
        was[field] = value;
      }
    } else if (same) {
      marks[field] = { kind: 'copy', value: value! };
    } else if (text !== '') {
      was[field] = 'copy';
    }
  }
  return {
    ...(Object.keys(marks).length ? { scaleMarks: marks } : {}),
    ...(Object.keys(was).length ? { scaleWas: was } : {}),
  };
}

/** 取引履歴の明細の小標（第 3 条〔仮番〕・PC だけ）。fields は総重量→皮重の順 */
export interface SavedScaleTag {
  kind: 'scale' | 'copy' | 'edited';
  fields: { field: ScaleField; kind: 'scale' | 'copy' | 'edited'; scale: number | null; hand: number; mode?: ScaleTakeModeKind }[];
}

/**
 * 保存済みの明細の出所から履歴の小標を作る。1 格でも手で直していれば「秤→手」、全部秤なら「秤」、複写だけなら「複」。
 * 出所の無い明細（旧い伝票・手打ち）は null ＝ 何も出さない
 */
export function savedScaleTag(item: Pick<SlipItem, keyof SourceCols | 'grossWeight' | 'emptyWeight'> & ModeCols): SavedScaleTag | null {
  const fields: SavedScaleTag['fields'] = [];
  for (const field of ['gross', 'tare'] as const) {
    const p = prefix(field);
    const source = item[`${p}ScaleSource`];
    if (source !== 'TRUCK' && source !== 'COPY') continue;
    const raw = item[`${p}ScaleValue`];
    const value = finitePositive(raw) ? raw : null;
    const hand = Number(field === 'gross' ? item.grossWeight : item.emptyWeight);
    if (!Number.isFinite(hand) || hand <= 0) continue;
    if (source === 'TRUCK' && value == null) continue;
    const same = value != null && value === hand;
    const mode = source === 'TRUCK' ? modeOf(item[`${p}ScaleTakeMode`]) : undefined;
    fields.push({ field, kind: same ? (source === 'TRUCK' ? 'scale' : 'copy') : 'edited', scale: source === 'TRUCK' ? value : null, hand,
      ...(mode ? { mode } : {}) });
  }
  if (fields.length === 0) return null;
  const kind = fields.some((f) => f.kind === 'edited') ? 'edited' : fields.some((f) => f.kind === 'scale') ? 'scale' : 'copy';
  return { kind, fields };
}

const kgText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** 小標の字・色・title（改行区切りで格ごと）。tone: scale＝青（秤のまま）／muted＝灰（複写・手で直した。赤にしない） */
export function savedScaleTagFace(tag: SavedScaleTag, t: (key: TranslationKey, params?: TranslateParams) => string):
  { label: string; tone: 'scale' | 'muted'; title: string } {
  // 秤のままの格が全部同じ取り入れ方なら札に出す（「秤・直前」「秤・ゆれ中」）。混ざっていれば「秤」で、title が格ごとに言う
  const modes = new Set(tag.fields.filter((f) => f.kind === 'scale').map((f) => f.mode ?? 'STABLE'));
  const one = modes.size === 1 ? [...modes][0] : 'STABLE';
  const scaleKey = one === 'JUST_LEFT' ? 'scale.src.scaleJustLeft' : one === 'UNSTABLE' ? 'scale.src.scaleSwing' : 'scale.src.scale';
  const label = t(tag.kind === 'edited' ? 'scale.src.edited' : tag.kind === 'copy' ? 'scale.src.copy' : scaleKey);
  const lines = tag.fields.map((f) => {
    const name = t(f.field === 'gross' ? 'scale.field.gross' : 'scale.field.tare');
    const scaleTip = f.mode === 'JUST_LEFT' ? 'scale.src.justLeftTip' : f.mode === 'UNSTABLE' ? 'scale.src.swingTip' : 'scale.src.scaleTip';
    const body = f.kind === 'scale' ? t(scaleTip, { time: '' }).trim()
      : f.kind === 'copy' ? t('scale.src.copyTip', { time: '' }).trim()
      : f.scale != null ? t('scale.src.editedTip', { scale: kgText(f.scale), hand: kgText(f.hand) })
      : t('scale.src.editedCopyTip', { hand: kgText(f.hand) });
    return `${name}: ${body}`;
  });
  return { label, tone: tag.kind === 'scale' ? 'scale' : 'muted', title: lines.join('\n') };
}

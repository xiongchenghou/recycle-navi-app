import type { TranslateParams, TranslationKey } from '../i18n';
import type { SlipFormItem } from '../types';
import type { ScaleField } from './scaleTake';
import { scaleMarkValid } from './scaleTruckEntry';

/**
 * 保存前の対比行（大秤データ活用 第 4 条〔仮番〕・大王 11-10 問答卡・D 稿 AtpaQwpWzkW7qaCvhg7oPy）の判断だけを置く純関数。
 * 開単頁は呼んで出すだけ（JSX に条件を書かない・頁に描画テストが無いため）。
 *
 * <ul>
 *   <li>🔴 数字を並べるだけ。容差・赤・弾窓・保存／印刷を止めることはしない（裁定 247 再確認）</li>
 *   <li>比べるのは扣重前（ダスト引・重量引の前）の 総重量 − 皮重</li>
 *   <li>秤の側に 1 格でも秤の数が無ければ「—」。不完全な和で假の差を出さない</li>
 *   <li>正味の直接入力（総重量 0）・調整行（重量が全部 0）・kg でない行（本・個）は数えない</li>
 *   <li>「上の皮重と同じ」の複写は、複写した数ではなく<b>上の行の格の秤の数</b>を辿る（上を手で直してから複写しても、秤の側は秤の数のまま）</li>
 * </ul>
 */

/** 複写の行き先と元は反対の格（買取: 上の皮重 → 総重量／販売: 上の総重量 → 皮重・{@code scaleCopyLine}） */
const otherField = (field: ScaleField): ScaleField => (field === 'gross' ? 'tare' : 'gross');

/**
 * 格の上の秤の数。手で直した後は {@code scaleWas}（直す前の読み値）。手打ち・空なら null。
 * 複写（印または直す前が複写）は 1 つ上の行の反対の格を辿る。辿れなければ null
 */
export function scaleSideValue(rows: readonly CompareRow[], index: number, field: ScaleField): number | null {
  let i = index;
  let f = field;
  for (let hop = 0; hop <= rows.length; hop += 1) {
    const row = rows[i];
    if (!row) return null;
    const text = f === 'gross' ? row.grossWeight : row.emptyWeight;
    if (text == null || String(text).trim() === '') return null;
    let source: number | 'copy' | null = null;
    if (scaleMarkValid(row, f)) {
      const mark = row.scaleMarks![f]!;
      source = mark.kind === 'copy' ? 'copy' : mark.value;
    } else {
      const was = row.scaleWas?.[f];
      source = was === 'copy' ? 'copy' : typeof was === 'number' && Number.isFinite(was) ? was : null;
    }
    if (source !== 'copy') return source;
    i -= 1;
    f = otherField(f);
  }
  return null;
}

/**
 * 手で直した後の {@code scaleWas}。印が嘘になった格（裁定 215 ⑥ で外す）は、空にしていなければ直す前の読み値を残す。
 * 空にした格・新しい秤の印が本当の格は消す。変わらなければ<b>同じ参照</b>を返す（effect が回り続けないため）
 */
export function scaleWasAfterEdit(row: CompareRow): CompareRow['scaleWas'] {
  const before = row.scaleWas;
  const next: NonNullable<CompareRow['scaleWas']> = { ...before };
  let changed = false;
  for (const field of ['gross', 'tare'] as const) {
    const text = field === 'gross' ? row.grossWeight : row.emptyWeight;
    const blank = text == null || String(text).trim() === '';
    const mark = row.scaleMarks?.[field];
    let value: number | 'copy' | undefined = next[field];
    if (blank || (mark && scaleMarkValid(row, field))) value = undefined;
    // 複写を直したときは「元は複写」だけ残す（複写した数は上の行の手直しを含み得るので、秤の数として使わない）
    else if (mark) value = mark.kind === 'copy' ? 'copy' : mark.value;
    if (value !== next[field]) {
      if (value === undefined) delete next[field]; else next[field] = value;
      changed = true;
    }
  }
  if (!changed) return before;
  return next.gross === undefined && next.tare === undefined ? undefined : next;
}

export type CompareRow = Pick<SlipFormItem, 'grossWeight' | 'emptyWeight' | 'scaleMarks' | 'scaleWas'>;

export type ScaleCompare =
  /** 量った行がまだ無い */
  | { kind: 'empty' }
  /** 量った行はあるが、秤の数が揃っていない格がある（手打ち・皮重待ち） */
  | { kind: 'noScale'; slip: number | null }
  | { kind: 'same'; scale: number; slip: number }
  /** diff ＝ 伝票 − 秤（kg） */
  | { kind: 'diff'; scale: number; slip: number; diff: number };

const num = (text: string | null | undefined): number => {
  const n = Number(String(text ?? '').trim());
  return Number.isFinite(n) ? n : 0;
};
/** 0.01kg 単位の整数で数える（0.1 + 0.2 の端数で「違う」と言わない） */
const cents = (kg: number) => Math.round(kg * 100);

/** isKg: その行が kg の品目か（本・個の行は重量の比べに入れない・{@code entryItemUnit} で判る） */
export function compareScaleWithSlip<R extends CompareRow>(rows: readonly R[], isKg: (row: R) => boolean = () => true): ScaleCompare {
  let any = false;
  let complete = true;
  let scaleCents = 0;
  let slipCents = 0;
  let slipRows = 0;
  for (const [index, row] of rows.entries()) {
    if (!isKg(row)) continue;
    const gross = num(row.grossWeight);
    const tare = num(row.emptyWeight);
    // 総重量も皮重も 0／空 ＝ 空行・正味の直接入力・調整行。数えない
    if (gross <= 0 && tare <= 0) continue;
    any = true;
    if (gross > 0) { slipCents += cents(gross) - cents(tare); slipRows += 1; }
    const g = scaleSideValue(rows, index, 'gross');
    const t = scaleSideValue(rows, index, 'tare');
    if (g == null || t == null) complete = false;
    else scaleCents += cents(g) - cents(t);
  }
  if (!any) return { kind: 'empty' };
  const slip = slipCents / 100;
  if (!complete) return { kind: 'noScale', slip: slipRows > 0 ? slip : null };
  const scale = scaleCents / 100;
  return scaleCents === slipCents
    ? { kind: 'same', scale, slip }
    : { kind: 'diff', scale, slip, diff: (slipCents - scaleCents) / 100 };
}

export type ScaleCompareT = (key: TranslationKey, params?: TranslateParams) => string;
/** 出し方。tone: muted＝灰（同じ・まだ比べられない）／diff＝本文より目立つ琥珀（赤にしない・判定ではないので） */
export interface ScaleCompareFace { text: string; tone: 'muted' | 'diff' }

const kg = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} kg`;
const signed = (n: number) => `${n > 0 ? '+' : '−'}${kg(Math.abs(n))}`;

/**
 * 対比行の文。{@code shown=false}（大秤の開関が切）なら null ＝ 行そのものを出さない（今と同じ）。
 * 開関が入なら<b>いつも 1 行</b>（データが無くても「—」で同じ高さ）。onlyThis＝拆単の片割れで、相方と繋げられない
 */
export function scaleCompareFace(cmp: ScaleCompare, opts: { shown: boolean; onlyThis?: boolean }, t: ScaleCompareT): ScaleCompareFace | null {
  if (!opts.shown) return null;
  const dash = '—';
  const scale = cmp.kind === 'same' || cmp.kind === 'diff' ? kg(cmp.scale) : dash;
  const slip = cmp.kind === 'empty' ? dash : cmp.slip == null ? dash : kg(cmp.slip);
  const parts = [t('slip.scaleCompare.line', { scale, slip })];
  if (cmp.kind === 'diff') parts.push(t('slip.scaleCompare.diff', { diff: signed(cmp.diff) }));
  if (opts.onlyThis && cmp.kind !== 'empty') parts.push(t('slip.scaleCompare.onlyThis'));
  return { text: parts.join('　'), tone: cmp.kind === 'diff' ? 'diff' : 'muted' };
}

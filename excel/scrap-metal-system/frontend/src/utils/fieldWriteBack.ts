import type { SlipFormItem } from '../types';
import type { FieldSnapshot, PendingContext } from './fieldSharedWorkSnapshot';
import { FIELD_ROW_KEY_PREFIX } from './fieldOrderTabs';
import { fieldLineSettled } from './fieldLiveRows';

/**
 * PC で直した外場の明細を外場へ書き戻す（双向実時間 ①-b-2・D 草稿 v5 ⑧）の判断だけ。通信は hooks/useFieldWriteBack。
 *
 * 書き戻すのは<b>外場が記録した読取の行</b>（鍵 `field:<readingId>`）の 5 欄だけ ——
 * 品目・総重量・皮重・ダスト率・重量引。単価・金額は PC だけの欄なので送らない。PC で足した行は外場へ送らない（今回の範囲外）。
 */

export type FieldWriteInputs = {
  itemId: string;
  weight: string;
  deductionWeight: string;
  tareWeight: string;
  dustRate: string;
};

const DECIMAL = /^[0-9]+(\.[0-9]*)?$/;

/** 入力欄の文字を後端の十進の形へ（空は空・全角や符号・指数は不正＝null） */
function decimal(raw: string | undefined, emptyAs: string | null): string | null {
  const v = (raw ?? '').trim();
  if (v === '') return emptyAs;
  if (!DECIMAL.test(v)) return null;
  return v.endsWith('.') ? v.slice(0, -1) : v;
}

/** 外場の読取 ID（外場の行でなければ null） */
export function fieldReadingIdOf(item: SlipFormItem | undefined): string | null {
  const key = item?.clientItemKey;
  return key && key.startsWith(FIELD_ROW_KEY_PREFIX) ? key.slice(FIELD_ROW_KEY_PREFIX.length) : null;
}

/**
 * 行の値から送る形を作る。送れない（品目が無い・総重量が空・数字でない・上限超え・正味が負）なら null ——
 * そのときは送らない（後端の INVALID_READING を毎回踏まない）。入力中の途中の形もここで落ちるだけで、整えば送る。
 */
export function writeInputsOf(item: SlipFormItem): FieldWriteInputs | null {
  if (item.productId === undefined || item.productId === null || !Number.isInteger(Number(item.productId)) || Number(item.productId) <= 0) return null;
  const weight = decimal(item.grossWeight, null);
  const tareWeight = decimal(item.emptyWeight, '0');
  const dustRate = decimal(item.dustRate, '0');
  const deductionWeight = decimal(item.weightDeduction, '0');
  if (weight === null || tareWeight === null || dustRate === null || deductionWeight === null) return null;
  const g = Number(weight), t = Number(tareWeight), r = Number(dustRate), d = Number(deductionWeight);
  if (g > 99999.9 || r > 100 || g < t) return null;
  const base = g - t;
  const dust = Math.round(base * r) / 100;
  if (base - dust - d < -1e-9) return null;
  return { itemId: String(item.productId), weight, deductionWeight, tareWeight, dustRate };
}

/** 外場がいま持っている値（記録済み読取）。比べるのは数としてだけ（"12.50" と "12.5" は同じ） */
export type FieldRecorded = { itemId: string; unitCode: string; weight: string; deductionWeight: string; tareWeight: string; dustRate: string };

export function sameAsRecorded(inputs: FieldWriteInputs, rec: FieldRecorded | undefined): boolean {
  if (!rec) return false;
  const eq = (a: string, b: string) => Number(a) === Number(b);
  return inputs.itemId === rec.itemId && eq(inputs.weight, rec.weight) && eq(inputs.deductionWeight, rec.deductionWeight)
    && eq(inputs.tareWeight, rec.tareWeight) && eq(inputs.dustRate, rec.dustRate);
}

const WRITE_CELLS = ['itemId', 'weight', 'deductionWeight', 'tareWeight', 'dustRate'] as const;

/**
 * 版がずれて断られた後に送り直す値（11-09 ② 同時編集・設計稿 v3 §1）: 外場の最新の値に、<b>PC が直した格だけ</b>を重ねる。
 * PC が直した格＝送ろうとした値が、直す前に知っていた外場の値（base）と違う格。base が無い（外場がまだ記録していない）なら全部 PC の格。
 * 外場の最新も無ければ PC の値そのまま。外場が別の格を直していたら、その格は外場の値のまま送る（黙って古い値へ戻さない）
 */
export function overlayOwnCells(mine: FieldWriteInputs, base: FieldRecorded | undefined, latest: FieldRecorded | undefined): FieldWriteInputs {
  if (!latest) return mine;
  const out: FieldWriteInputs = { itemId: latest.itemId, weight: latest.weight, deductionWeight: latest.deductionWeight, tareWeight: latest.tareWeight, dustRate: latest.dustRate };
  for (const k of WRITE_CELLS) {
    const touched = !base || (k === 'itemId' ? mine.itemId !== base.itemId : Number(mine[k]) !== Number(base[k]));
    if (touched) out[k] = mine[k];
  }
  return out;
}

/** 行（line）の今の版・柵と、書くのに要る読取ごとの事実。snapshot から作る */
export type FieldLineState = { version: number; fence: number; pendingContext: PendingContext | null };
export type FieldWriteIndex = {
  epoch: number;
  open: boolean;
  lines: Map<string, FieldLineState>;
  readingLine: Map<string, string>;
  recorded: Map<string, FieldRecorded>;
  /** 外場がもう入力していない行（fieldLineSettled）。外場の租約が残っていても PC は取り上げて書く */
  settled: Set<string>;
};

export function fieldWriteIndexOf(snap: FieldSnapshot): FieldWriteIndex {
  const state = snap.kernel.result.state;
  const lines = new Map<string, FieldLineState>();
  const pending = new Map((snap.fieldState?.sourceStates ?? []).map((s) => [s.lineId, s.pendingContext] as const));
  for (const [id, l] of Object.entries(state.lines)) lines.set(id, { version: l.version, fence: l.fence, pendingContext: pending.get(id) ?? null });
  const readingLine = new Map<string, string>();
  const recorded = new Map<string, FieldRecorded>();
  for (const src of snap.readingSources) {
    readingLine.set(src.readingId, src.lineId);
    const rec = src.recordedSource;
    if (src.sourceStatus !== 'AUTHORITATIVE' || !rec) continue;
    recorded.set(src.readingId, {
      itemId: rec.productId ?? '', unitCode: rec.unitCode, weight: rec.grossDecimal, deductionWeight: rec.deductionDecimal,
      tareWeight: rec.tareDecimal ?? '0', dustRate: rec.dustRateDecimal ?? '0',
    });
  }
  const settled = new Set([...lines.keys()].filter((id) => fieldLineSettled(snap, id)));
  return { epoch: state.epoch, open: state.lifecycle === 'open', lines, readingLine, recorded, settled };
}

/**
 * 後端の答えで進んだ行の版・柵を取り込む。snapshot は自分の書き込みより古いことがあるので、版が下がる方向には戻さない。
 */
export function mergeLineState(prev: FieldLineState | undefined, next: { version: number; fence: number; pendingContext?: PendingContext | null }): FieldLineState {
  if (prev && prev.version > next.version) return prev;
  return { version: next.version, fence: next.fence, pendingContext: next.pendingContext !== undefined ? next.pendingContext : (prev?.pendingContext ?? null) };
}

/**
 * snapshot で版が<b>外から</b>進んだ行。自分の租約・書き込みの答えで既に知っている版までは「進んだ」に数えない
 * （数えると、自分の放した版で断られた値を送り直し続ける）。作業の世代（epoch）が変わった・前の帳簿が無いなら全部。
 */
export function advancedLinesOf(prev: FieldWriteIndex | undefined, next: FieldWriteIndex): Set<string> {
  const out = new Set<string>();
  const same = prev !== undefined && prev.epoch === next.epoch;
  for (const [id, l] of next.lines) {
    const p = same ? prev.lines.get(id) : undefined;
    if (!p || l.version > p.version) out.add(id);
  }
  return out;
}

/** 版・柵・世代がずれて断られた —— 最新の snapshot を読み直してからなら通る見込みがある（同じ古い版を送り直しても必ず断られる） */
export function staleLineRejection(reason: string | null | undefined): boolean {
  return reason === 'VERSION_CONFLICT' || reason === 'STALE_FENCE' || reason === 'STALE_EPOCH';
}

let seqCounter = 0;
/** 端末×作業ごとに一度きりの番号（後端は同じ番号の二度使いを CLIENT_SEQUENCE_CONFLICT で断る）。ms×1000＋連番 */
export function nextClientSeq(now: number = Date.now()): number {
  seqCounter = (seqCounter + 1) % 1000;
  return now * 1000 + seqCounter;
}

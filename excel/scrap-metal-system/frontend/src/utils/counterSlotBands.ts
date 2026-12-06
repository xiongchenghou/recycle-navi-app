import type { SlotBand, SlotSettings } from '../api/counterSlotSettings';

/**
 * 明細待ちスロットの「金額の段」表の判断（D 草稿 v1 MiowF8St1Up4MLyw9juCcp・大王 2026-11-01 照这版做）。
 * 画面は並べるだけ —— 判断はここに置き vitest で固定する（並行窓口の作法 ⑦）。
 * 最後の正は後端 CounterSlotService.checkedBands。ここは打つ途中で赤くするための写し。
 */
export const MAX_SLOT_BANDS = 20;
/** 後端の上限（999,999,999,999 円）と同じ桁数 */
export const MAX_SLOT_YEN_DIGITS = 12;

/** 入力の途中は空欄があり得るので文字列で持つ（数字だけ） */
export interface BandDraft {
  fromYen: string;
  normalRatePct: string;
  colaRatePct: string;
}

export interface SlotDraft {
  enabled: boolean;
  bands: BandDraft[];
}

export type BandErrorCode = 'fromEmpty' | 'fromNotAbove' | 'normalEmpty' | 'colaEmpty' | 'sumOver';

export interface BandError {
  code: BandErrorCode;
  /** fromNotAbove: 前の段の金額／sumOver: 合計の % */
  value?: number;
}

/** 行ごとに赤くする格。message は 1 行に 1 つだけ出す（行の高さを変えない・裁定 111） */
export interface BandRowErrors {
  from: boolean;
  normal: boolean;
  cola: boolean;
  message: BandError | null;
}

export const draftOf = (s: SlotSettings): SlotDraft => ({
  enabled: s.enabled,
  bands: s.bands.map(b => ({ fromYen: String(b.fromYen), normalRatePct: String(b.normalRatePct), colaRatePct: String(b.colaRatePct) })),
});

/** 全角も半角へ・数字以外は捨てる・桁を切る */
export function digitsOnly(raw: string, maxDigits: number): string {
  const half = raw.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  return half.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, maxDigits);
}

const num = (s: string) => (s === '' ? null : Number(s));

export function rowErrors(bands: BandDraft[]): BandRowErrors[] {
  return bands.map((b, i) => {
    const e: BandRowErrors = { from: false, normal: false, cola: false, message: null };
    const add = (err: BandError) => { if (!e.message) e.message = err; };
    if (i > 0) {
      const from = num(b.fromYen);
      const prev = num(bands[i - 1].fromYen);
      if (from == null) { e.from = true; add({ code: 'fromEmpty' }); }
      else if (prev != null && from <= prev) { e.from = true; add({ code: 'fromNotAbove', value: prev }); }
    }
    const normal = i === 0 ? num(b.normalRatePct) : 0;
    const cola = num(b.colaRatePct);
    if (i === 0 && normal == null) { e.normal = true; add({ code: 'normalEmpty' }); }
    if (cola == null) { e.cola = true; add({ code: 'colaEmpty' }); }
    const sum = (normal ?? 0) + (cola ?? 0);
    if (sum > 100) { e.normal = i === 0; e.cola = true; add({ code: 'sumOver', value: sum }); }
    return e;
  });
}

export const hasErrors = (errs: BandRowErrors[]) => errs.some(e => e.message != null);

/** この段がどこまで効くか。次の段の金額 −1。次が未入力・逆順なら null（「〜 ？」）、最後なら 'open'（上限なし） */
export function rangeEnd(bands: BandDraft[], i: number): number | 'open' | null {
  const next = bands[i + 1];
  if (!next) return 'open';
  const from = num(bands[i].fromYen) ?? 0;
  const nextFrom = num(next.fromYen);
  return nextFrom != null && nextFrom > from ? nextFrom - 1 : null;
}

/** 100 回中: 普通・コーラ・はずれ（比例の帯にも使う。打ち途中でも帯が 100 をはみ出さないよう詰める） */
export function hundredSplit(b: BandDraft, first: boolean): { normal: number; cola: number; miss: number } {
  const normal = first ? Math.min(100, num(b.normalRatePct) ?? 0) : 0;
  const cola = Math.min(100 - normal, num(b.colaRatePct) ?? 0);
  return { normal, cola, miss: 100 - normal - cola };
}

/** 送る形。enabled・kgPerTruck は読んだ値（画面にない kgPerTruck は触らない）。普通は 0 円の段だけ */
export function toSettings(draft: SlotDraft, loaded: SlotSettings): SlotSettings {
  return {
    enabled: draft.enabled,
    kgPerTruck: loaded.kgPerTruck,
    bands: draft.bands.map((b, i): SlotBand => ({
      fromYen: i === 0 ? 0 : Number(b.fromYen),
      normalRatePct: i === 0 ? Number(b.normalRatePct) : 0,
      colaRatePct: Number(b.colaRatePct),
    })),
  };
}

export function isDirty(draft: SlotDraft, loaded: SlotSettings): boolean {
  const base = draftOf(loaded);
  return draft.enabled !== base.enabled || JSON.stringify(draft.bands) !== JSON.stringify(base.bands);
}

/** 「＋ 段を追加」: 末尾に空の段（金額とコーラは空・普通は 0） */
export function addBand(bands: BandDraft[]): BandDraft[] {
  if (bands.length >= MAX_SLOT_BANDS) return bands;
  return [...bands, { fromYen: '', normalRatePct: '0', colaRatePct: '' }];
}

/** 0 円の段（先頭）は消せない */
export function removeBand(bands: BandDraft[], i: number): BandDraft[] {
  if (i <= 0 || i >= bands.length) return bands;
  return bands.filter((_, j) => j !== i);
}

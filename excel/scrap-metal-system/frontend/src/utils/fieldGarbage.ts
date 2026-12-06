import { emptySlipFormItem, type OffSlipChargeLine, type OffSlipChargeType, type SlipFormItem } from '../types';
import { GARBAGE_PRODUCT_ID } from './fieldSharedWorkSnapshot';
import { FIELD_ROW_KEY_PREFIX, fieldRowKey, type FieldReadingPatch, type FieldReadingValue } from './fieldOrderTabs';
import { lineFromType, normalizeOffSlipQuantity, offSlipAllowed, weighedOffSlipQuantity } from './offSlipCharges';

/**
 * 外場のゴミ（10-30 大王批 D 草稿 3DUeBkSRfLW89pU7cvmnpo 案 1・契約 field-gomi-contract §3）を、PC の開単のゴミ行（別収費用）へ映す判断。
 * 外場は総重量・皮重だけを送る（productId 'gomi'）。単価は PC のゴミの単価（既定・後台で設定）、金額は PC だけ。
 * 行は {@code clientKey = field:<readingId>} で引く。品目の行（mergeFieldReadings）と同じく、
 * 操作員が手を入れた欄は上書きせず conflicts に数え、操作員が消した行は戻さない。外場が消した読取で PC の行は消さない。
 */
export const isFieldGarbage = (v: Pick<FieldReadingValue, 'productId'>) => v.productId === GARBAGE_PRODUCT_ID;
/** 外場が量ったゴミ行（黄の札「🚚 外場が入力」） */
export const isFieldGarbageLine = (l: Pick<OffSlipChargeLine, 'clientKey'>) => (l.clientKey ?? '').startsWith(FIELD_ROW_KEY_PREFIX);

const kg = (text: string | undefined) => {
  const n = Number(text ?? '');
  return Number.isFinite(n) ? normalizeOffSlipQuantity(n, 'KG') : 0;
};

export function mergeFieldGarbage(
  lines: readonly OffSlipChargeLine[] | undefined,
  patches: readonly FieldReadingPatch[],
  gomiType: OffSlipChargeType,
  slipType: string | null | undefined,
): { lines: OffSlipChargeLine[]; changed: boolean; conflicts: number } {
  let next = [...(lines ?? [])];
  let changed = false;
  let conflicts = 0;
  // 販売の伝票にゴミ行は無い（offSlipAllowed）。外場も販売には出さない
  if (!offSlipAllowed(slipType)) return { lines: next, changed, conflicts };
  for (const p of patches) {
    const key = fieldRowKey(p.readingId);
    const gross = kg(p.gross), tare = kg(p.tare ?? '0');
    const idx = next.findIndex((l) => l.clientKey === key);
    if (idx < 0) {
      if (p.prev) continue; // 一度置いた行を操作員が消した
      next = [...next, { ...lineFromType(gomiType), clientKey: key, grossWeight: gross, tareWeight: tare, quantity: weighedOffSlipQuantity(gross, tare) }];
      changed = true;
      continue;
    }
    const line = next[idx];
    const was = p.prev;
    // 外場が前回置いた値のまま＝手を入れていない
    const untouched = (cur: number | null | undefined, prevVal: string | undefined) => (was ? cur === kg(prevVal) : cur == null);
    let g = line.grossWeight ?? null, t = line.tareWeight ?? null, conflict = false;
    if (g !== gross) { if (untouched(g, was?.gross)) g = gross; else conflict = true; }
    if (t !== tare) { if (untouched(t, was?.tare ?? '0')) t = tare; else conflict = true; }
    if (conflict) conflicts += 1;
    if (g !== line.grossWeight || t !== line.tareWeight) {
      const grossWeight = g ?? 0, tareWeight = t ?? 0;
      next = next.map((l, i) => (i === idx ? { ...l, grossWeight, tareWeight, quantity: weighedOffSlipQuantity(grossWeight, tareWeight) } : l));
      changed = true;
    }
  }
  return { lines: next, changed, conflicts };
}

/**
 * 外場が読取の種類を直した（品目 ⇄ ゴミ・correctReading）とき、前の種類の行を外して新しい種類の行として扱わせる（Codex #1224 P1）。
 * そのままだと前の行が残り（ゴミの重量が買取代に入る／品目に直したのにゴミ代を引く）、新しい行は「前回値があるのに行が無い＝操作員が消した」と
 * 見られて足されない。前の行が見つかれば外し（品目の行は空行に替えて位置を保つ）、その読取の prev を消して新規として渡す。
 * 前の行が無い（操作員が消した）ときは prev を残す —— 新しい種類でも戻さない。
 */
export function migrateFieldKind(
  items: SlipFormItem[],
  lines: readonly OffSlipChargeLine[] | undefined,
  patches: readonly FieldReadingPatch[],
): { items: SlipFormItem[]; lines: OffSlipChargeLine[]; patches: FieldReadingPatch[]; itemsChanged: boolean; linesChanged: boolean } {
  let nextItems = items, nextLines = [...(lines ?? [])], itemsChanged = false, linesChanged = false;
  const nextPatches = patches.map((p) => {
    if (!p.prev || isFieldGarbage(p.prev) === isFieldGarbage(p)) return p;
    const key = fieldRowKey(p.readingId);
    if (isFieldGarbage(p.prev)) {
      if (!nextLines.some((l) => l.clientKey === key)) return p;
      nextLines = nextLines.filter((l) => l.clientKey !== key);
      linesChanged = true;
    } else {
      const idx = nextItems.findIndex((it) => it.clientItemKey === key);
      if (idx < 0) return p;
      nextItems = nextItems.map((it, i) => (i === idx ? emptySlipFormItem() : it));
      itemsChanged = true;
    }
    const { prev: _prev, ...fresh } = p;
    return fresh;
  });
  return { items: nextItems, lines: nextLines, patches: nextPatches, itemsChanged, linesChanged };
}

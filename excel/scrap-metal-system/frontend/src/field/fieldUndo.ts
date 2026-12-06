/**
 * 外場の「元に戻す」（大王 11-01 改動清单 第二版 第 3・4 条・D 草稿 AMLUzjtuwgaHBu9hg1eVwr）。
 * 消した・直した直後に下へ黒い条を 15 秒浮かべ、最近の 1 回だけを戻す。条は浮き層（裁定 111）。
 * 条は手を塞がない（11-13）: 層の上には出さない・他を押せば下がる・条の字の上を押しても下の物に届く（.fm-undo は pointer-events:none・釦だけ受ける）。
 * 槽は 1 つ —— 新しい操作は前の条を置き換える。タブを替えたら消す（別の来場の物を戻さない）。
 * 2.2 の「車番の ×」「車両詳細の ×」も同じ条（FieldPage の offerUndo）を使う。
 */
import { isGomiRow, isOfficeRow, type FieldRow } from './fieldModel';

/** 条が浮いている時間。手套版で 8 秒 → 15 秒（手袋で押し直すのに 8 秒は短い・D 草稿 KhBhxsTwDTxJV5ApcJZmxm） */
export const UNDO_MS = 15000;

export type FieldUndoOffer = {
  id: number;
  /** この来場のタブでだけ見せる・戻す */
  tabKey: string | null;
  text: string;
  revert: () => Promise<unknown> | void;
};

const WEIGHT_KEYS = ['gross', 'tare', 'dustRate', 'deduction'] as const;

/** 重量の 4 欄のどれかが変わったか（品名は見ない） */
export function weightsChanged(a: FieldRow, b: FieldRow): boolean {
  return WEIGHT_KEYS.some((k) => a[k] !== b[k]);
}

/** target の重量 4 欄を src の値へ戻す（品名・読取はそのまま） */
export function withWeightsOf(target: FieldRow, src: FieldRow): FieldRow {
  return { ...target, gross: src.gross, tare: src.tare, dustRate: src.dustRate, deduction: src.deduction };
}

/** 消した行を、新しい行として書き直す形（読取は付け直す・新しい仮キー） */
export function revivedRow(src: FieldRow, key: string): FieldRow {
  return { ...src, key, readingId: null, lineId: null, attempt: null };
}

/** 「明細をクリア」で消す行（直せる行だけ。内場が持っている来場の行・内場が作った行 `pc-` は残す＝外場では行ごと消さない） */
export function clearTargets(rows: readonly FieldRow[], editable: (r: FieldRow) => boolean): FieldRow[] {
  return rows.filter((r) => editable(r) && !isOfficeRow(r));
}

/** 重量の格の左端の ×：直せる・総重量に値がある・その格を打っていない・ゴミの行ではない */
export function grossClearable(row: FieldRow, editable: boolean, focused: boolean): boolean {
  return editable && !focused && !isGomiRow(row) && row.gross.trim() !== '';
}

/** 総重量だけを空にした行（皮重・ダスト・重量引はそのまま） */
export function withGrossCleared(row: FieldRow): FieldRow {
  return { ...row, gross: '' };
}

/**
 * 今のタブで条を見せるか。層（品名・重量の鍵盤・車番・⋯・言語・確認）が開いている間は出さない
 * —— 条が品名の枡の上に 15 秒浮いて押せなかった（大王 11-13 問答卡「不挡手」）。層を閉じて 15 秒の内ならまた出る
 */
export function undoVisible(offer: FieldUndoOffer | null, activeKey: string | null, layerOpen = false): offer is FieldUndoOffer {
  return !!offer && offer.tabKey === activeKey && !layerOpen;
}

/** 条を引っ込める層が開いているか。FieldPage の層は全部ここで数える（足したら 1 行足す・試験も 1 行） */
export function undoLayerOpen(layers: { sheet: unknown; focus: unknown; menu: unknown; langOpen: boolean; discardAsk: unknown }): boolean {
  return !!layers.sheet || !!layers.focus || !!layers.menu || layers.langOpen || !!layers.discardAsk;
}

/** 条を見せている間に押した所: 条の「元に戻す」なら残す・それ以外はどこでも条を下げる（その一押しはそのまま効く） */
export function undoDismissedBy(target: { closest?: (sel: string) => unknown } | null): boolean {
  return !target?.closest?.('[data-field-undo]');
}

/**
 * 書いてある行の総重量を × で空にすると、その行は読取を外した「画面にだけある行」になる。
 * 画面にだけある行は末尾に並ぶので、そのままだと 1 行目が 3 行目へ飛ぶ（裁定 111）。
 * anchors[行キー] = 消す前にすぐ下にいた行のキー。その行の前へ差し込む（居なくなっていれば末尾）。
 */
export function placeLocalRows(server: readonly FieldRow[], local: readonly FieldRow[], anchors: Readonly<Record<string, string>>): FieldRow[] {
  const out = [...server];
  const tail: FieldRow[] = [];
  for (const r of local) {
    const before = anchors[r.key];
    const i = before === undefined ? -1 : out.findIndex((x) => x.key === before);
    if (i < 0) tail.push(r); else out.splice(i, 0, r);
  }
  return [...out, ...tail];
}

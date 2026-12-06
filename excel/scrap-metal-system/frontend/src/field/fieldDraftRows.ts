/**
 * 品名をまだ選んでいない行（重量だけ打った行）と、品名まで選んだのに後端へ書けなかった行を端末に覚えておく
 * （#1064・総司令 10-24「量った重量を落とすな」／書けなかった行は A 10-25：切れても・再読み込みでも消さない）。
 *
 * 品名が無い行は後端へ書けない（品名を選んだ時に書く）。画面の中だけに持つと、再読み込み・iPad の Safari が裏で落とす・
 * 通信が切れる、のどれでも量った重量が消え、車はもう秤を降りている。だからこの端末の localStorage に置く。
 *
 * - 置くのは「後端の行でない（readingId なし）」で、品名なし・重量が何か打ってある行か、品名と重量がそろっている行（書けなかった・書いている最中）。
 *   後端へ書けたら画面から消え、ここからも消える。書けなかった行は試した読取（attempt）も持つ —— 後端が記録まで済ませていたら作り直した画面でもそれに結ぶ
 * - 来場は当日だけなので 1 日を過ぎた分は読むときに捨てる
 * - 読み直した行には新しい画面キーを振る（画面キーの通し番号は読み込みごとに 1 から振り直すので、古いキーとぶつかる）
 * - 置けない・読めないときは今までどおり（画面の間だけ覚える）—— 外場の操作は止めない
 */
import { rowNeedsProduct, rowUnsaved, type FieldRow } from './fieldModel';

export type FieldDraftRows = {
  /** タブのキー → 品名待ちの行 */
  load(now: number): Record<string, FieldRow[]>;
  save(rows: Record<string, FieldRow[]>, now: number): void;
};

const KEY = 'field-draft-rows/1';
const MAX_AGE_MS = 24 * 3600_000;
const TEXT_FIELDS = ['key', 'productName', 'gross', 'tare', 'dustRate', 'deduction'] as const;

const isRow = (r: unknown): r is FieldRow => {
  const v = r as FieldRow | null;
  return !!v && TEXT_FIELDS.every((f) => typeof v[f] === 'string');
};
/** 端末に置く値打ちのある行（後端に無く、品名を待つ重量の行か、品名と重量がそろって書けていない行） */
export const isDraftRow = (r: FieldRow): boolean => !r.readingId && (rowNeedsProduct(r) || rowUnsaved(r));

/**
 * 通信が切れた時に残す行（品名待ちの重量の行と、書けていない行）。鍵盤を開いていた行は開く前の形へ戻し、足したばかりなら残さない
 * （大王 10-24 問答卡「断线也留在平板」・打ちかけの字は捨てる #985 は不変）
 */
export function keepDraftRows(
  rows: Record<string, FieldRow[]>,
  open: { row: FieldRow; created: boolean } | null,
): Record<string, FieldRow[]> {
  const out: Record<string, FieldRow[]> = {};
  for (const [tab, rs] of Object.entries(rows)) {
    const kept = rs
      .flatMap((r) => (open && r.key === open.row.key ? (open.created ? [] : [open.row]) : [r]))
      .filter(isDraftRow);
    if (kept.length) out[tab] = kept;
  }
  return out;
}

let draftSeq = 0;
/** 読んだ値から、形の合う・1 日以内・品名待ちか書けていない行だけ残す */
export function freshDraftRows(raw: unknown, now: number): Record<string, FieldRow[]> {
  const out: Record<string, FieldRow[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [tab, v] of Object.entries(raw as Record<string, unknown>)) {
    const e = v as { at?: unknown; rows?: unknown } | null;
    if (!e || typeof e.at !== 'number' || now - e.at >= MAX_AGE_MS || !Array.isArray(e.rows)) continue;
    const rows = e.rows.filter(isRow)
      .map((r): FieldRow => ({
        ...r, key: `draft:${++draftSeq}`, readingId: null, lineId: null,
        productId: typeof r.productId === 'string' ? r.productId : null, // '' はその他（品名未入力）・null だけがまだ選んでいない
        attempt: typeof r.attempt === 'string' && r.attempt ? r.attempt : null,
      }))
      .filter(isDraftRow);
    if (rows.length) out[tab] = rows;
  }
  return out;
}

/** この端末の localStorage に置く（本番） */
export function localFieldDraftRows(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): FieldDraftRows {
  return {
    load(now) {
      try {
        const s = storage.getItem(KEY);
        return s ? freshDraftRows(JSON.parse(s), now) : {};
      } catch {
        return {};
      }
    },
    save(rows, now) {
      try {
        const keep = Object.fromEntries(Object.entries(rows)
          .map(([tab, rs]) => [tab, rs.filter(isDraftRow)] as const)
          .filter(([, rs]) => rs.length > 0)
          .map(([tab, rs]) => [tab, { at: now, rows: rs }]));
        if (Object.keys(keep).length) storage.setItem(KEY, JSON.stringify(keep));
        else storage.removeItem(KEY);
      } catch { /* 置けなくても打つのは止めない */ }
    },
  };
}

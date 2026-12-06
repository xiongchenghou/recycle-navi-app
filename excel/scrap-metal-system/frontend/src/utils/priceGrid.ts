import { toHalfWidthNum } from './toHalfWidth';
import { bulkPreviewPrice, parsePriceInput, priceTypo, type PriceTypo } from './productBoard';

/**
 * 商品管理「価格表」の判断（大王 2026-10-27・草稿 XxEAFyLwKjwamDkekdNYAV・裁定 155〔仮番〕）。
 * Excel のように格を直してから「保存 N 件」でまとめて送る。JSX に条件を書かない（並行窓口の作法 ⑦）。
 *
 * - 格の鍵は `商品id:BUY|SALE`。開表時の値（baseline）と直した値（edits）を別に持ち、送るときは baseline を expected にする
 *   —— 後端が行をロックしてから比べ、他の人が先に変えた格は書かずに返す（細則 5）。
 * - 連動している商品の買値は基準から決まるので直せない（貼り付け・一括も飛ばす）。売値は直せる。
 * - 絞り込み・検索は行を隠すだけ。直した格は消えず、「保存 N 件」は隠れた行も数える（細則 2）。
 */

export type GridField = 'BUY' | 'SALE';
export const GRID_FIELDS: readonly GridField[] = ['BUY', 'SALE'];

export interface GridRow {
  id: number;
  buy: number;
  sale: number | null;
  /** 連動している（買値が基準＋固定差額で決まる） */
  linked: boolean;
}

export type GridKey = `${number}:${GridField}`;
export const gridKey = (id: number, field: GridField): GridKey => `${id}:${field}`;
export function parseGridKey(key: GridKey): { id: number; field: GridField } {
  const [id, field] = key.split(':');
  return { id: Number(id), field: field as GridField };
}

export const rowValue = (row: GridRow, field: GridField): number | null => (field === 'BUY' ? row.buy : row.sale);
const isEditable = (row: GridRow, field: GridField) => !(field === 'BUY' && row.linked);

/** 開表時の値。直していない格は再読込のたびに今の値へ寄せる（直した格は開表時の値のまま＝衝突を拾える） */
export function rebaseline(
  rows: readonly GridRow[], prev: ReadonlyMap<GridKey, number | null> | null, edits: ReadonlyMap<GridKey, number>,
): Map<GridKey, number | null> {
  const next = new Map<GridKey, number | null>();
  for (const row of rows) {
    for (const field of GRID_FIELDS) {
      const key = gridKey(row.id, field);
      next.set(key, edits.has(key) && prev?.has(key) ? prev.get(key) ?? null : rowValue(row, field));
    }
  }
  return next;
}

export type CellCommit = { kind: 'invalid' } | { kind: 'revert' } | { kind: 'set'; value: number };

/**
 * 格に打った字を確かめる（細則 3）。全角数字も受ける。空・負・数字でない・小数 3 桁以上は invalid（赤く光って元のまま）。
 * 元の値と同じなら revert（青を消す）。空は「元から空の売値」のときだけ revert（埋まっている値を表で消すことはしない）。
 */
export function commitCellInput(raw: string, baseline: number | null): CellCommit {
  const s = toHalfWidthNum(raw).replace(/，/g, ',').trim();
  if (s === '') return baseline == null ? { kind: 'revert' } : { kind: 'invalid' };
  const value = parsePriceInput(s);
  if (value == null) return { kind: 'invalid' };
  return value === baseline ? { kind: 'revert' } : { kind: 'set', value };
}

export interface GridChange {
  key: GridKey;
  productId: number;
  field: GridField;
  expected: number | null;
  value: number;
  typo: PriceTypo | null;
}

/** 送る格の一覧（隠れた行も含む）。typo は ±30%・桁の黄色（元が空・0 なら付かない） */
export function gridChanges(edits: ReadonlyMap<GridKey, number>, baseline: ReadonlyMap<GridKey, number | null>): GridChange[] {
  const out: GridChange[] = [];
  for (const [key, value] of edits) {
    const { id, field } = parseGridKey(key);
    const expected = baseline.get(key) ?? null;
    if (expected === value) continue;
    out.push({ key, productId: id, field, expected, value, typo: expected == null ? null : priceTypo(expected, value) });
  }
  return out;
}

/** 黄色を全部 ✓ したか（保存釦の可否） */
export function allTyposAcked(changes: readonly GridChange[], acked: ReadonlySet<GridKey>): boolean {
  return changes.every(c => !c.typo || acked.has(c.key));
}

/** 「変化」欄の字: +20（+1.6%）／−5（−10%）。元が空・0 なら % を付けない */
export function deltaText(oldValue: number, newValue: number, locale = 'ja-JP'): string {
  const diff = Math.round((newValue - oldValue) * 100) / 100;
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
  const num = Math.abs(diff).toLocaleString(locale, { maximumFractionDigits: 2 });
  if (!(oldValue > 0)) return `${sign}${num}`;
  const pct = Math.round((diff / oldValue) * 1000) / 10;
  const pctSign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return `${sign}${num}（${pctSign}${Math.abs(pct)}%）`;
}

/** 打てる格を画面の順に並べる（行ごとに 買値 → 売値・連動の買値は飛ばす） */
export function editableOrder(rows: readonly GridRow[]): GridKey[] {
  const out: GridKey[] = [];
  for (const row of rows) for (const field of GRID_FIELDS) if (isEditable(row, field)) out.push(gridKey(row.id, field));
  return out;
}

/** Enter＝同じ列の下の格・Tab＝右（行の終わりは次の行の頭）。行き先が無ければその場 */
export function nextKey(order: readonly GridKey[], key: GridKey, direction: 'down' | 'right'): GridKey {
  const at = order.indexOf(key);
  if (at < 0) return key;
  if (direction === 'right') return order[at + 1] ?? key;
  const { field } = parseGridKey(key);
  return order.slice(at + 1).find(k => parseGridKey(k).field === field) ?? key;
}

export interface PasteResult {
  /** 値は直した値。null は「元の値と同じなので青を外す」 */
  entries: [GridKey, number | null][];
  filled: number;
  skippedLinked: number;
  invalid: number;
  overflow: number;
  lastKey: GridKey;
}

/**
 * Excel から 1 列を貼る（細則 1）。選んだ格から下へ、画面に見えている順に 1 格ずつ（分類をまたいでも）。
 * 連動の買値は飛ばして数える。数字でない字は入れずに数える。行が足りない分は入れずに数える。
 * 2 行未満なら null（ふつうの貼り付けとして格に入れる）。
 */
export function pasteColumn(
  rows: readonly GridRow[], startId: number, field: GridField, text: string,
  baseline: ReadonlyMap<GridKey, number | null>,
): PasteResult | null {
  const lines = text.split(/\r?\n/).map(line => line.split('\t')[0]).filter(line => line.trim() !== '');
  if (lines.length < 2) return null;
  let i = rows.findIndex(r => r.id === startId);
  if (i < 0) return null;
  const entries: [GridKey, number | null][] = [];
  let filled = 0, skippedLinked = 0, invalid = 0, consumed = 0;
  let lastKey = gridKey(startId, field);
  for (const line of lines) {
    while (i < rows.length && !isEditable(rows[i], field)) { skippedLinked++; i++; }
    if (i >= rows.length) break;
    const key = gridKey(rows[i].id, field);
    const result = commitCellInput(line, baseline.get(key) ?? null);
    consumed++;
    lastKey = key;
    i++;
    if (result.kind === 'invalid') { invalid++; continue; }
    entries.push([key, result.kind === 'set' ? result.value : null]);
    filled++;
  }
  return { entries, filled, skippedLinked, invalid, overflow: lines.length - consumed, lastKey };
}

export type BulkMode = '+YEN' | '-YEN' | '+PCT' | '-PCT';

/**
 * 一括（細則 4）: 勾した行の買値／売値へ、開表時の値から ±円・±% を入れる。青い格へ入れるだけで保存はしない。
 * % は bulkPreviewPrice（小数 2 桁で四捨五入・0 未満は 0）。連動の買値・空の売値は飛ばす。
 */
export function bulkEntries(
  rows: readonly GridRow[], selected: ReadonlySet<number>, field: GridField, mode: BulkMode, amount: number,
  baseline: ReadonlyMap<GridKey, number | null>,
): [GridKey, number | null][] {
  if (!Number.isFinite(amount) || amount <= 0) return [];
  const signed = mode.startsWith('-') ? -amount : amount;
  const kind = mode.endsWith('PCT') ? 'PERCENT' : 'FIXED';
  const out: [GridKey, number | null][] = [];
  for (const row of rows) {
    if (!selected.has(row.id) || !isEditable(row, field)) continue;
    const key = gridKey(row.id, field);
    const old = baseline.get(key) ?? null;
    if (old == null) continue;
    const next = bulkPreviewPrice(old, kind, signed);
    out.push([key, next === old ? null : next]);
  }
  return out;
}

/** 直した格を当てる（null は青を外す） */
export function applyEntries(edits: ReadonlyMap<GridKey, number>, entries: readonly [GridKey, number | null][]): Map<GridKey, number> {
  const next = new Map(edits);
  for (const [key, value] of entries) {
    if (value == null) next.delete(key); else next.set(key, value);
  }
  return next;
}

/** 連動商品の買値の見込み（基準の格に打った値で、その場で動かす）。moved は開表時の値と違うとき */
export function linkedPreview(
  baseId: number, fixedDelta: number, dependentId: number,
  edits: ReadonlyMap<GridKey, number>, baseline: ReadonlyMap<GridKey, number | null>,
): { value: number | null; moved: boolean } {
  const baseKey = gridKey(baseId, 'BUY');
  const base = edits.get(baseKey) ?? baseline.get(baseKey) ?? null;
  if (base == null) return { value: null, moved: false };
  const value = Math.round((base + fixedDelta) * 100) / 100;
  return { value, moved: value !== (baseline.get(gridKey(dependentId, 'BUY')) ?? null) };
}

/** 分類の見出しの ✓: 連動でない行が 1 つ以上あって全部 ✓ なら true */
export function groupChecked(rows: readonly GridRow[], selected: ReadonlySet<number>): boolean {
  const pickable = rows.filter(r => !r.linked);
  return pickable.length > 0 && pickable.every(r => selected.has(r.id));
}

export function toggleGroup(rows: readonly GridRow[], selected: ReadonlySet<number>): Set<number> {
  const next = new Set(selected);
  const on = !groupChecked(rows, selected);
  for (const row of rows) if (!row.linked) { if (on) next.add(row.id); else next.delete(row.id); }
  return next;
}

export interface GridConflict {
  current: number | null;
  changedBy: string | null;
  changedAt: string | null;
}

export type CellTone = 'plain' | 'edited' | 'typo' | 'conflict' | 'empty';

/** 格の色（打てる格だけ。連動の買値は呼ぶ側で linkedPreview を出す）。赤は打ち直すまで残る */
export function cellTone(
  key: GridKey, baseline: ReadonlyMap<GridKey, number | null>, edits: ReadonlyMap<GridKey, number>,
  conflicts: ReadonlyMap<GridKey, GridConflict>,
): { tone: CellTone; value: number | null } {
  const old = baseline.get(key) ?? null;
  if (edits.has(key)) {
    const value = edits.get(key)!;
    return { tone: old != null && priceTypo(old, value) ? 'typo' : 'edited', value };
  }
  if (conflicts.has(key)) return { tone: 'conflict', value: old };
  return { tone: old == null ? 'empty' : 'plain', value: old };
}

/**
 * 価格表の列幅（2026-11-19 大王紧急）。表は `table-fixed`。品名だけ `auto` にしてあると、
 * 固定列の合計が画面より広い手機・iPad 縦では品名が 0 幅に潰れ、どの行がどの商品か分からなくなった。
 * だから表に最小幅（固定列の合計＋品名の最低幅）を持たせ、足りない幅は表の中で横に流す。
 * 勾選と品名は左に貼り付ける（ProductPriceGrid）。列は減らさない。
 * - phone（〜767px）: 勾選＋品名＋分類＋買値 が 375pt に収まる幅
 * - narrow（768〜1499px）: 今までの幅のまま（最小幅だけ足す）
 * - wide（1500px〜）: 今のまま（品名は固定 300px）
 */
export type PriceGridTier = 'phone' | 'narrow' | 'wide';
export interface PriceGridLayout { cols: string[]; nameMin: number; minWidth: number }

export function priceGridLayout(tier: PriceGridTier): PriceGridLayout {
  const cols = tier === 'phone'
    ? ['36px', 'auto', '64px', '120px', '120px', '120px', '120px']
    : tier === 'narrow'
      ? ['36px', 'auto', '72px', '220px', '140px', '150px', '140px']
      : ['44px', '300px', '110px', '250px', '190px', '200px', '190px', 'auto'];
  const nameMin = tier === 'phone' ? 128 : tier === 'narrow' ? 160 : 0;
  const fixed = cols.reduce((s, w) => s + (w.endsWith('px') ? Number(w.slice(0, -2)) : 0), 0);
  return { cols, nameMin, minWidth: tier === 'wide' ? 0 : fixed + nameMin };
}

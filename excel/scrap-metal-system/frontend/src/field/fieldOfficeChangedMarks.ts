/**
 * 「内場が変更」の札（裁定 278〔仮番〕・D v2 定稿 J3TefZ9opoLLkNSu9gMsxq・大王 11-13 卡答「要」）。
 *
 * <p>内場（または別の外場端末）が変えた格に札を<b>残す</b>。黄色に光るのは約 2 秒（{@code officeChangedCells}・一回の読み直しだけ）だが、
 * 札は外場の人がその格で「決定」を押すまで消えない —— 押した時は外場の数を採る（書くのは今までどおり保存の道）。</p>
 * <ul>
 *   <li>内場がもう一度変えたら、また札を付ける</li>
 *   <li>車（作業）ごとに覚える。別の車へ切り替えて戻っても残る</li>
 *   <li>端末の記憶だけ（後端へ送らない）。読み込み直したら消える</li>
 *   <li>行が消えたら、その行の札も捨てる</li>
 * </ul>
 * <p>行のキーは仮キーから読取 id へ変わることがあるので、覚えるのは {@code 読取 id:欄}。画面へ返すのは {@code 行キー:欄}。</p>
 */
import type { FieldCell, FieldRow } from './fieldModel';

/** workId → `${readingId}:${欄}` */
export type OfficeChangedMarks = Map<string, Set<string>>;

const split = (k: string): [string, string] => { const i = k.lastIndexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; };

/**
 * 今回の読み直しで変わった格（{@code 行キー:欄}）を札に足し、いま残っている札を {@code 行キー:欄} で返す。
 * 読取の無い行（まだ後端に無い＝内場は触れない）は札を付けない
 */
export function stickOfficeMarks(marks: OfficeChangedMarks, workId: string, rows: FieldRow[], changed: string[]): string[] {
  const readingOf = new Map(rows.filter((r) => r.readingId).map((r) => [r.key, r.readingId as string]));
  const keyOf = new Map(rows.filter((r) => r.readingId).map((r) => [r.readingId as string, r.key]));
  const set = marks.get(workId) ?? new Set<string>();
  for (const c of changed) {
    const [rowKey, cell] = split(c);
    const readingId = readingOf.get(rowKey);
    if (readingId) set.add(`${readingId}:${cell}`);
  }
  const out: string[] = [];
  for (const k of [...set]) {
    const [readingId, cell] = split(k);
    const rowKey = keyOf.get(readingId);
    if (!rowKey) { set.delete(k); continue; }   // 行が消えた
    out.push(`${rowKey}:${cell}`);
  }
  if (set.size > 0) marks.set(workId, set); else marks.delete(workId);
  return out;
}

/** 外場がこの行のこの格で「決定」を押した —— 札を外し、残りを {@code 行キー:欄} で返す */
export function ackOfficeMarks(marks: OfficeChangedMarks, workId: string, rows: FieldRow[], readingId: string, cells: FieldCell[]): string[] {
  const set = marks.get(workId);
  if (set) for (const c of cells) set.delete(`${readingId}:${c}`);
  return stickOfficeMarks(marks, workId, rows, []);
}
